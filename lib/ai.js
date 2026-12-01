/**
 * lib/ai.js — единая точка обращения к языковой модели.
 *
 * Поддерживаются два варианта, переключаются переменными окружения:
 *
 *  1) Gemini (по умолчанию)
 *     GEMINI_API_KEY, GEMINI_MODEL
 *     При 404/503/500 перебирает резервные модели.
 *
 *  2) Любой OpenAI-совместимый API (OpenAI, Groq, OpenRouter, DeepSeek, Mistral…)
 *     AI_PROVIDER=openai
 *     OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL
 *
 * Важно про таймауты: Vercel обрывает функцию по maxDuration (30 с в vercel.json).
 * Поэтому на одну попытку отводится 9 с, на все попытки — 22 с. Иначе платформа
 * вернёт HTML-страницу 504, и клиент покажет демо-режим.
 */

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
const GEMINI_FALLBACKS = ["gemini-3.7-flash", "gemini-3.6-flash", "gemini-flash-latest"];

const OPENAI_DEFAULT_BASE = "https://api.openai.com/v1";
const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

const ATTEMPT_TIMEOUT_MS = 8000;
const TOTAL_BUDGET_MS = 18000;

/** Ошибка обращения к модели: хранит HTTP-статус, провайдера и модель. */
export class ModelError extends Error {
  constructor(status, message, meta) {
    super(`Model API error ${status}: ${message}`);
    this.status = Number(status) || 0;
    this.provider = meta && meta.provider;
    this.model = meta && meta.model;
  }
}

/** Какой провайдер использовать. */
export function resolveProvider() {
  const explicit = String(process.env.AI_PROVIDER || "").trim().toLowerCase();
  if (explicit === "openai" || explicit === "openai-compatible" || explicit === "compatible") {
    return "openai";
  }
  if (explicit === "gemini") {
    return "gemini";
  }
  // Явно не задан: если есть только OpenAI-совместимый ключ — используем его
  if (!process.env.GEMINI_API_KEY && process.env.OPENAI_API_KEY) {
    return "openai";
  }
  return "gemini";
}

/** Описание конфигурации для /api/health. */
export function aiConfig() {
  const provider = resolveProvider();
  if (provider === "openai") {
    return {
      provider,
      model: process.env.OPENAI_MODEL || OPENAI_DEFAULT_MODEL,
      baseUrl: process.env.OPENAI_BASE_URL || OPENAI_DEFAULT_BASE,
      keyConfigured: Boolean(process.env.OPENAI_API_KEY)
    };
  }
  return {
    provider,
    model: process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL,
    fallbacks: geminiCandidates().slice(1),
    keyConfigured: Boolean(process.env.GEMINI_API_KEY)
  };
}

function geminiCandidates() {
  const primary = process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  return [primary]
    .concat(GEMINI_FALLBACKS)
    .filter((name, index, list) => Boolean(name) && list.indexOf(name) === index);
}

/** fetch с таймаутом: зависший запрос превращается в понятную ошибку 504. */
async function fetchWithTimeout(url, options, timeoutMs, meta) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new ModelError(504, `нет ответа за ${Math.round(timeoutMs / 1000)} с`, meta);
    }
    throw new ModelError(0, String((error && error.message) || error), meta);
  } finally {
    clearTimeout(timer);
  }
}

/** Достаёт текст ошибки провайдера и вырезает ключ, если он там оказался. */
async function upstreamMessage(response, apiKey) {
  const raw = await response.text().catch(() => "");
  let message = raw;

  try {
    const parsed = JSON.parse(raw);
    message = parsed?.error?.message || parsed?.message || raw;
  } catch (parseError) {
    /* тело не JSON — оставляем как есть */
  }

  if (apiKey) {
    message = String(message).split(apiKey).join("[ключ скрыт]");
  }
  return String(message).slice(0, 300);
}

/* ---------------------------------------------------------
 * Gemini (generateContent)
 * ------------------------------------------------------- */
async function requestGemini(model, apiKey, system, messages, settings) {
  const meta = { provider: "gemini", model };

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }]
    })),
    generationConfig: {
      temperature: settings.temperature,
      maxOutputTokens: settings.maxTokens
    }
  };

  if (settings.json) {
    body.generationConfig.responseMimeType = "application/json";
  }

  const response = await fetchWithTimeout(
    `${GEMINI_ENDPOINT}/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body)
    },
    ATTEMPT_TIMEOUT_MS,
    meta
  );

  if (!response.ok) {
    throw new ModelError(response.status, await upstreamMessage(response, apiKey), meta);
  }

  const data = await response.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();

  if (!text) {
    throw new ModelError(502, "пустой ответ модели", meta);
  }
  return text;
}

async function callGemini(system, messages, settings) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ModelError(0, "GEMINI_API_KEY is not configured", { provider: "gemini" });
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let lastError = null;

  for (const model of geminiCandidates()) {
    if (Date.now() > deadline) {
      break;
    }
    try {
      const text = await requestGemini(model, apiKey, system, messages, settings);
      return { text, provider: "gemini", model };
    } catch (error) {
      lastError = error;
      const retryable = error.status === 404 || error.status === 503 || error.status === 500;
      if (!retryable) {
        throw error;
      }
      console.warn(`ai: gemini ${model} unavailable (${error.status}), trying next`);
    }
  }

  throw lastError || new ModelError(503, "все модели недоступны", { provider: "gemini" });
}

/* ---------------------------------------------------------
 * OpenAI-совместимый API (OpenAI, Groq, OpenRouter, DeepSeek…)
 * ------------------------------------------------------- */
async function requestOpenAI(model, apiKey, baseUrl, system, messages, settings) {
  const meta = { provider: "openai", model };

  const body = {
    model,
    temperature: settings.temperature,
    max_tokens: settings.maxTokens,
    messages: [{ role: "system", content: system }].concat(
      messages.map((message) => ({
        role: message.role === "assistant" ? "assistant" : "user",
        content: message.content
      }))
    )
  };

  if (settings.json) {
    body.response_format = { type: "json_object" };
  }

  async function send(payload) {
    const response = await fetchWithTimeout(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(payload)
      },
      ATTEMPT_TIMEOUT_MS,
      meta
    );

    if (!response.ok) {
      throw new ModelError(response.status, await upstreamMessage(response, apiKey), meta);
    }

    const data = await response.json();
    const text = String(data?.choices?.[0]?.message?.content || "").trim();
    if (!text) {
      throw new ModelError(502, "пустой ответ модели", meta);
    }
    return text;
  }

  try {
    return await send(body);
  } catch (error) {
    // Некоторые провайдеры не поддерживают response_format — повторяем без него
    const text = String((error && error.message) || "");
    if (settings.json && error.status === 400 && /response_format|json_object/i.test(text)) {
      const fallbackBody = { ...body };
      delete fallbackBody.response_format;
      return send(fallbackBody);
    }
    throw error;
  }
}

async function callOpenAI(system, messages, settings) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new ModelError(0, "OPENAI_API_KEY is not configured", { provider: "openai" });
  }

  const model = process.env.OPENAI_MODEL || OPENAI_DEFAULT_MODEL;
  const baseUrl = (process.env.OPENAI_BASE_URL || OPENAI_DEFAULT_BASE).replace(/\/+$/, "");

  const text = await requestOpenAI(model, apiKey, baseUrl, system, messages, settings);
  return { text, provider: "openai", model };
}

/* ---------------------------------------------------------
 * Публичный интерфейс
 * ------------------------------------------------------- */
/**
 * @param {string} system — системный промпт
 * @param {{role: string, content: string}[]} messages — история диалога
 * @param {{json?: boolean, temperature?: number, maxTokens?: number}} [options]
 * @returns {Promise<{text: string, provider: string, model: string}>}
 */
export async function callModel(system, messages, options = {}) {
  const settings = {
    json: Boolean(options.json),
    temperature: typeof options.temperature === "number" ? options.temperature : 0.3,
    maxTokens: Number(options.maxTokens) || 2048
  };

  return resolveProvider() === "openai"
    ? callOpenAI(system, messages, settings)
    : callGemini(system, messages, settings);
}
