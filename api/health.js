/**
 * /api/health — диагностика окружения (только GET).
 *
 * Ничего не генерирует и не тратит квоту: запрашивает у провайдера список моделей.
 * Отвечает на вопросы:
 *  - какой провайдер выбран (Gemini или OpenAI-совместимый API);
 *  - задан ли ключ;
 *  - валиден ли ключ;
 *  - доступна ли модель из настроек;
 *  - какие модели вообще доступны.
 *
 * Ключ не возвращается: только факт наличия и список моделей.
 */

import { aiConfig, openAIKey } from "../lib/ai.js";

/** Диагностика не должна висеть: 8 секунд на запрос списка моделей. */
const TIMEOUT_MS = 8000;

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Метод не поддерживается. Используйте GET." });
  }

  const config = aiConfig();
  const result = {
    provider: config.provider,
    label: config.label || null,
    model: config.model,
    keyVar: config.keyVar || null,
    detectedProviders: config.detected || [],
    keyConfigured: config.keyConfigured,
    keyValid: null,
    modelAvailable: null,
    models: [],
    error: null
  };

  if (!config.keyConfigured) {
    result.error = `${config.keyVar || "API_KEY"} не задан в переменных окружения этого деплоя.`;
    return res.status(200).json(result);
  }

  try {
    if (config.provider !== "gemini") {
      return res.status(200).json(await checkOpenAI(config, result));
    }
    return res.status(200).json(await checkGemini(config, result));
  } catch (error) {
    result.error = String((error && error.message) || error).slice(0, 300);
    return res.status(200).json(result);
  }
}

/* ---------------------------------------------------------
 * Gemini: ListModels (бесплатно, без генерации)
 * ------------------------------------------------------- */
async function checkGemini(config, result) {
  const apiKey = process.env.GEMINI_API_KEY;

  const response = await fetch(`${GEMINI_ENDPOINT}?pageSize=200`, {
    headers: { "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    result.keyValid = false;
    result.error = `ListModels HTTP ${response.status}: ${text.slice(0, 300)}`;
    return result;
  }

  const data = await response.json();
  const models = Array.isArray(data.models) ? data.models : [];

  const usable = models
    .filter((item) => Array.isArray(item.supportedGenerationMethods))
    .filter((item) => item.supportedGenerationMethods.includes("generateContent"))
    .map((item) => String(item.name || "").replace(/^models\//, ""))
    .filter(Boolean);

  result.keyValid = true;
  result.modelsTotal = usable.length;
  result.models = usable.filter((name) => name.includes("flash")).slice(0, 30);
  result.modelAvailable = usable.includes(config.model);

  if (!result.modelAvailable) {
    result.error = `Модель ${config.model} недоступна этому ключу. Выберите модель из models и задайте её в GEMINI_MODEL.`;
  }
  return result;
}

/* ---------------------------------------------------------
 * OpenAI-совместимый API: GET /models (OpenAI, Groq, OpenRouter…)
 * ------------------------------------------------------- */
async function checkOpenAI(config, result) {
  const apiKey = openAIKey(config.provider) || process.env.OPENAI_API_KEY;
  const baseUrl = String(config.baseUrl || "").replace(/\/+$/, "");

  const response = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    result.keyValid = false;
    result.error = `GET /models HTTP ${response.status}: ${text.slice(0, 300)}`;
    return result;
  }

  const data = await response.json();
  const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const ids = list
    .map((item) => String(item.id || item.name || ""))
    .filter(Boolean);

  result.keyValid = true;
  result.modelsTotal = ids.length;
  // OpenRouter отдаёт сотни моделей — показываем бесплатные, иначе первые 40
  const free = ids.filter((id) => id.endsWith(":free"));
  result.models = (free.length ? free : ids).slice(0, 40);
  result.modelAvailable = ids.length === 0 ? null : ids.includes(config.model);
  result.baseUrl = baseUrl;

  if (result.modelAvailable === false) {
    result.error = `Модель ${config.model} отсутствует в списке провайдера. Проверьте OPENAI_MODEL.`;
  }
  return result;
}
