/**
 * /api/health — диагностика окружения (только GET).
 *
 * Ничего не генерирует и не тратит квоту: запрашивает у Google список моделей,
 * доступных текущему ключу. Помогает ответить на вопросы:
 *  - задан ли GEMINI_API_KEY;
 *  - валиден ли ключ;
 *  - существует ли модель из GEMINI_MODEL;
 *  - какие flash-модели вообще доступны.
 *
 * Секреты не раскрываются: ключ не возвращается, только факт его наличия.
 */
const DEFAULT_MODEL = "gemini-3.8-flash";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Метод не поддерживается. Используйте GET." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;

  const result = {
    keyConfigured: Boolean(apiKey),
    modelFromEnv: process.env.GEMINI_MODEL || null,
    model,
    keyValid: null,
    modelAvailable: null,
    flashModels: [],
    error: null
  };

  if (!apiKey) {
    result.error = "GEMINI_API_KEY не задан в переменных окружения этого деплоя.";
    return res.status(200).json(result);
  }

  try {
    const response = await fetch(`${ENDPOINT}?pageSize=200`, {
      headers: { "x-goog-api-key": apiKey }
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      result.keyValid = false;
      result.error = `ListModels HTTP ${response.status}: ${text.slice(0, 300)}`;
      return res.status(200).json(result);
    }

    const data = await response.json();
    const models = Array.isArray(data.models) ? data.models : [];

    const usable = models
      .filter((item) => Array.isArray(item.supportedGenerationMethods))
      .filter((item) => item.supportedGenerationMethods.includes("generateContent"))
      .map((item) => String(item.name || "").replace(/^models\//, ""))
      .filter(Boolean);

    result.keyValid = true;
    result.flashModels = usable.filter((name) => name.includes("flash")).slice(0, 30);
    result.modelAvailable = usable.includes(model);
    result.modelsTotal = usable.length;

    if (!result.modelAvailable) {
      result.error = `Модель ${model} недоступна этому ключу. Выберите модель из flashModels и задайте её в GEMINI_MODEL.`;
    }

    return res.status(200).json(result);
  } catch (error) {
    result.error = String((error && error.message) || error).slice(0, 300);
    return res.status(200).json(result);
  }
}
