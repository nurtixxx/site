/**
 * lib/ai.js — единая точка обращения к языковой модели.
 *
 * Поддерживаются два варианта, переключаются переменными окружения:
 *
 *  1) Gemini (по умолчанию)
 *     GEMINI_API_KEY, GEMINI_MODEL
 *     При 404/503/500 перебирает резервные модели.
 *
 *  2) Любой OpenAI-совместимый API
 *     AI_PROVIDER=groq | openrouter | deepseek | mistral | openai
 *     Тогда достаточно одного ключа: GROQ_API_KEY, OPENROUTER_API_KEY и т.д.
 *     Необязательные переопределения: OPENAI_BASE_URL, OPENAI_MODEL,
 *     либо общий OPENAI_API_KEY для любого из них.
 *
 * Важно про таймауты: Vercel обрывает функцию по maxDuration (60 с в vercel.json).
 * Поэтому на одну попытку отводится 12 с, на всё — 32 с, а каждая попытка
 * дополнительно ограничена остатком общего бюджета. Иначе платформа вернёт
 * HTML-страницу 504, и клиент покажет демо-режим.
 */

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
/**
 * Резервные модели Gemini. Квота бесплатного тарифа считается отдельно для каждой
 * модели, поэтому при 429 имеет смысл пробовать следующую.
 * Lite-модели стоят раньше: они быстрее и обычно имеют более щедрый лимит.
 */
const GEMINI_FALLBACKS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-2.5-flash-lite",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-flash-latest"
];

const OPENAI_DEFAULT_BASE = "https://api.openai.com/v1";
const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

/**
 * Готовые профили OpenAI-совместимых провайдеров.
 * keyVar — имя переменной с ключом; OPENAI_API_KEY работает как общий вариант.
 */
const OPENAI_PRESETS = {
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    keyVar: "OPENAI_API_KEY"
  },
  groq: {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    keyVar: "GROQ_API_KEY"
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct",
    keyVar: "OPENROUTER_API_KEY"
  },
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    keyVar: "DEEPSEEK_API_KEY"
  },
  mistral: {
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    model: "mistral-small-latest",
    keyVar: "MISTRAL_API_KEY"
  }
};

/** Алиасы для AI_PROVIDER. */
const PROVIDER_ALIASES = {
  "openai-compatible": "openai",
  compatible: "openai",
  llm: "openai"
};

const ATTEMPT_TIMEOUT_MS = 12000;
const TOTAL_BUDGET_MS = 32000;

/** Модели, которые уже ответили 400 на thinkingConfig: второй раз не пробуем. */
const thinkingUnsupported = new Set();

/** Сколько времени осталось до общего дедлайна. */
function remainingMs(deadline) {
  return Math.max(0, deadline - Date.now());
}

/** Таймаут попытки: не больше лимита попытки и не больше остатка бюджета. */
function attemptTimeout(deadline) {
  return Math.max(1500, Math.min(ATTEMPT_TIMEOUT_MS, remainingMs(deadline)));
}

/** Ошибка обращения к модели: хранит HTTP-статус, провайдера и модель. */
export class ModelError extends Error {
  constructor(status, message, meta) {
    super(`Model API error ${status}: ${message}`);
    this.status = Number(status) || 0;
    this.provider = meta && meta.provider;
    this.model = meta && meta.model;
  }
}

function envKey(name) {
  const value = process.env[name];
  return value && String(value).trim() ? String(value).trim() : "";
}

/** Ключ для OpenAI-совместимого профиля: свой или общий OPENAI_API_KEY. */
export function openAIKey(provider) {
  const preset = OPENAI_PRESETS[provider];
  const specific = preset ? envKey(preset.keyVar) : "";
  return specific || envKey("OPENAI_API_KEY");
}

/** Все провайдеры, для которых в окружении есть ключ. */
export function detectedProviders() {
  const list = [];
  if (envKey("GEMINI_API_KEY")) {
    list.push("gemini");
  }
  for (const name of Object.keys(OPENAI_PRESETS)) {
    if (openAIKey(name)) {
      list.push(name);
    }
  }
  return list;
}

/** Какой провайдер использовать. */
export function resolveProvider() {
  const raw = String(process.env.AI_PROVIDER || "").trim().toLowerCase();
  const explicit = PROVIDER_ALIASES[raw] || raw;

  if (explicit === "gemini") {
    return "gemini";
  }
  if (explicit && OPENAI_PRESETS[explicit]) {
    return explicit;
  }

  // AI_PROVIDER не задан: Gemini в приоритете, иначе первый найденный ключ
  if (envKey("GEMINI_API_KEY")) {
    return "gemini";
  }
  for (const name of Object.keys(OPENAI_PRESETS)) {
    if (openAIKey(name)) {
      return name;
    }
  }
  return "gemini";
}

/** Описание конфигурации для /api/health. */
export function aiConfig() {
  const provider = resolveProvider();
  const detected = detectedProviders();

  if (provider !== "gemini") {
    const preset = OPENAI_PRESETS[provider] || OPENAI_PRESETS.openai;
    const key = openAIKey(provider);
    return {
      provider,
      label: preset.label,
      model: process.env.OPENAI_MODEL || preset.model,
      baseUrl: (process.env.OPENAI_BASE_URL || preset.baseUrl).replace(/\/+$/, ""),
      keyVar: key ? (envKey(preset.keyVar) ? preset.keyVar : "OPENAI_API_KEY") : preset.keyVar,
      keyConfigured: Boolean(key),
      detected
    };
  }

  return {
    provider,
    label: "Gemini",
    model: process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL,
    fallbacks: geminiCandidates().slice(1),
    keyVar: "GEMINI_API_KEY",
    keyConfigured: Boolean(envKey("GEMINI_API_KEY")),
    detected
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
function geminiBody(model, system, messages, settings, withThinkingOff) {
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

  // «Размышления» у Gemini 3.x могут занимать 10+ секунд — для оценки идеи
  // они не нужны. thinkingBudget: 0 отключает их там, где параметр поддерживается.
  if (withThinkingOff) {
    body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  return body;
}

async function requestGemini(model, apiKey, system, messages, settings, deadline) {
  const meta = { provider: "gemini", model };

  async function send(withThinkingOff) {
    return fetchWithTimeout(
      `${GEMINI_ENDPOINT}/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(geminiBody(model, system, messages, settings, withThinkingOff))
      },
      attemptTimeout(deadline),
      meta
    );
  }

  // Если модель уже один раз ответила 400 на thinkingConfig — больше не пробуем
  // с ним: это экономит целый запрос на каждом вызове.
  const tryThinkingOff = !thinkingUnsupported.has(model);
  let response = await send(tryThinkingOff);

  // Если модель не поддерживает thinkingConfig (Google отвечает общим 400
  // «Request contains an invalid argument») — повторяем без него.
  if (!response.ok && response.status === 400 && tryThinkingOff) {
    thinkingUnsupported.add(model);
    response = await send(false);
  }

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

async function callGemini(system, messages, settings, deadlineOverride) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ModelError(0, "GEMINI_API_KEY is not configured", { provider: "gemini" });
  }

  // Если вызывающий код задал общий дедлайн (например, на две попытки оценки),
  // берём его — иначе действует собственный бюджет этого вызова.
  const deadline = Math.min(Date.now() + TOTAL_BUDGET_MS, deadlineOverride || Infinity);
  let lastError = null;

  for (const model of geminiCandidates()) {
    // Меньше 1,5 с на попытку — уже нет смысла начинать новый запрос
    if (remainingMs(deadline) < 1500) {
      break;
    }
    try {
      const text = await requestGemini(model, apiKey, system, messages, settings, deadline);
      return { text, provider: "gemini", model };
    } catch (error) {
      lastError = error;
      // 429 — квота конкретной модели, у следующей может быть свой лимит
      const retryable = [429, 404, 500, 502, 503, 504].includes(error.status);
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
async function requestOpenAI(model, apiKey, baseUrl, system, messages, settings, deadline) {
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
      attemptTimeout(deadline),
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
    // Провайдер может не поддерживать response_format (400) или отвергнуть
    // сгенерированный JSON (json_validate_failed) — повторяем без строгого режима,
    // промпт всё равно требует JSON, а extractJson() уберёт обёртки.
    const text = String((error && error.message) || "");
    const jsonModeIssue =
      /response_format|json_object|json_validate_failed|failed to validate json/i.test(text);
    if (settings.json && error.status === 400 && jsonModeIssue) {
      const fallbackBody = { ...body };
      delete fallbackBody.response_format;
      return send(fallbackBody);
    }
    throw error;
  }
}

async function callOpenAI(provider, system, messages, settings, deadlineOverride) {
  const preset = OPENAI_PRESETS[provider] || OPENAI_PRESETS.openai;
  const apiKey = openAIKey(provider);

  if (!apiKey) {
    throw new ModelError(0, `${preset.keyVar} is not configured`, { provider });
  }

  const model = process.env.OPENAI_MODEL || preset.model;
  const baseUrl = (process.env.OPENAI_BASE_URL || preset.baseUrl).replace(/\/+$/, "");
  const deadline = Math.min(Date.now() + TOTAL_BUDGET_MS, deadlineOverride || Infinity);

  const text = await requestOpenAI(model, apiKey, baseUrl, system, messages, settings, deadline);
  return { text, provider, model };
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

  // options.deadline (мс, epoch) позволяет ограничить несколько вызовов подряд,
  // чтобы вместе они не вышли за maxDuration функции.
  const deadline = Number(options.deadline) > 0 ? Number(options.deadline) : 0;
  const provider = resolveProvider();
  return provider === "gemini"
    ? callGemini(system, messages, settings, deadline)
    : callOpenAI(provider, system, messages, settings, deadline);
}
