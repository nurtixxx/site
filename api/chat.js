/**
 * /api/chat — серверная функция Vercel (Node.js) для чат-бота «Ментор стартапов».
 *
 * Принимает POST { messages: [{ role, content }] }:
 *  - не больше 10 сообщений;
 *  - каждое сообщение — строка до 1000 символов;
 *  - допустимые роли: user и assistant (всё остальное отбрасывается).
 *
 * Возвращает { reply: "..." } либо { error: "..." }.
 * Провайдер модели выбирается в lib/ai.js, ключи — только в переменных окружения.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { callModel } from "../lib/ai.js";

const MAX_MESSAGES = 10;
const MAX_MESSAGE_LENGTH = 1000;

/**
 * Резервная копия системного промпта.
 * Основной текст — prompts/system-mentor.txt.
 */
const SYSTEM_PROMPT_FALLBACK = `Ты — дружелюбный ментор стартапов для студентов. Отвечай кратко, на русском,
по делу: валидация идеи, MVP, монетизация, первые клиенты, юнит-экономика.
Не обещай успех, не выставляй оценки в баллах, задавай уточняющий вопрос, если данных мало.
Вежливо отказывайся от вопросов не по теме (код за пользователя, другие предметы, юристы, медицина, политика, 18+).
Не используй markdown-разметку.`;

async function readPrompt(fileName) {
  try {
    return await readFile(path.join(process.cwd(), "prompts", fileName), "utf8");
  } catch (error) {
    return null;
  }
}

/** Понятное сообщение об ошибке модели (без раскрытия ключа). */
function modelErrorMessage(error) {
  const status = Number(error && error.status) || 0;
  const text = String((error && error.message) || "");

  if (/is not configured/.test(text)) {
    return "На сервере не задан ключ API.";
  }
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID/i.test(text)) {
    return "Ключ API отклонён провайдером.";
  }
  if (status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(text)) {
    return "Превышена квота провайдера. Подождите или переключитесь: AI_PROVIDER=groq + GROQ_API_KEY.";
  }
  if (status === 404 || /no longer available|NOT_FOUND/i.test(text)) {
    return "Модель недоступна. Выберите актуальную в GEMINI_MODEL или OPENAI_MODEL.";
  }
  if (status === 504) {
    return "Модель не ответила вовремя. Повторите запрос.";
  }
  return "AI-сервис временно недоступен. Попробуйте позже.";
}

/** Приводит историю к безопасному виду. */
function sanitizeMessages(input) {
  if (!Array.isArray(input)) {
    return [];
  }

  const cleaned = [];
  for (const item of input) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const role = item.role === "assistant" ? "assistant" : item.role === "user" ? "user" : null;
    const content = typeof item.content === "string" ? item.content.trim() : "";

    if (!role || !content) {
      continue;
    }
    cleaned.push({ role, content: content.slice(0, MAX_MESSAGE_LENGTH) });
  }

  // Оставляем только последние MAX_MESSAGES сообщений
  return cleaned.slice(-MAX_MESSAGES);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Метод не поддерживается. Используйте POST." });
  }

  try {
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch (error) {
        return res.status(400).json({ error: "Некорректный JSON в запросе." });
      }
    }
    if (!body || typeof body !== "object") {
      return res.status(400).json({ error: "Пустой запрос." });
    }

    const messages = sanitizeMessages(body.messages);
    const hasUserMessage = messages.some((message) => message.role === "user");

    if (!hasUserMessage) {
      return res.status(400).json({ error: "Добавьте хотя бы один вопрос ментору." });
    }

    const system = (await readPrompt("system-mentor.txt")) || SYSTEM_PROMPT_FALLBACK;

    let modelResult;
    try {
      modelResult = await callModel(system, messages, {
        json: false,
        temperature: 0.6,
        maxTokens: 900
      });
    } catch (modelError) {
      console.error("chat: model call failed", modelError.message);
      const noKey = /is not configured/.test(String(modelError.message || ""));
      return res.status(noKey ? 500 : 502).json({
        code: noKey ? "NO_KEY" : "MODEL_ERROR",
        error: modelErrorMessage(modelError)
      });
    }

    console.log("chat: ok via", modelResult.provider, modelResult.model);
    return res.status(200).json({ reply: modelResult.text.slice(0, 4000) });
  } catch (error) {
    console.error("chat: unexpected error", error);
    return res.status(500).json({ error: "Внутренняя ошибка сервера. Попробуйте позже." });
  }
}
