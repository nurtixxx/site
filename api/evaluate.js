/**
 * /api/evaluate — серверная функция Vercel (Node.js).
 *
 * Что делает:
 *  1) принимает POST с JSON {title, description, audience, monetization, region};
 *  2) проверяет длину описания (20–2000 символов), остальные поля обрезает до 300;
 *  3) вызывает модель через callModel() из lib/ai.js (Gemini или OpenAI-совместимый API);
 *  4) чистит возможные ```json-обёртки, парсит JSON и валидирует структуру;
 *  5) всегда отвечает JSON: либо результатом оценки, либо {valid:false,error}.
 *
 * Ключи API читаются только из process.env и никогда не попадают в клиент.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { callModel } from "../lib/ai.js";

const CRITERIA = [
  "problem_market",
  "uniqueness",
  "feasibility",
  "monetization",
  "scalability",
  "risks"
];

const DESCRIPTION_MIN = 20;
const DESCRIPTION_MAX = 2000;
const SHORT_FIELD_MAX = 300;

/**
 * Резервная копия системного промпта.
 * Основной текст лежит в prompts/system-evaluate.txt (его можно править без деплоя кода).
 */
const SYSTEM_PROMPT_FALLBACK = `Ты — старший венчурный аналитик. Оцени стартап-идею по шести критериям:
problem_market, uniqueness, feasibility, monetization, scalability, risks (для risks 10 = минимальный риск).
Верни ТОЛЬКО валидный JSON без markdown:
{"valid":true,"idea_title":"...","scores":{"problem_market":{"score":1,"comment":"..."},"uniqueness":{"score":1,"comment":"..."},"feasibility":{"score":1,"comment":"..."},"monetization":{"score":1,"comment":"..."},"scalability":{"score":1,"comment":"..."},"risks":{"score":1,"comment":"..."}},"strengths":["..."],"weaknesses":["..."],"recommendations":["..."],"similar_existing":["..."],"verdict":"..."}
Баллы — целые числа от 1 до 10. Пиши по-русски, кратко и критично.
Если входные данные не являются описанием стартап-идеи, верни {"valid":false,"error":"..."}.`;

/** Чтение промпта с диска (с запасным вариантом в константе). */
async function readPrompt(fileName) {
  try {
    return await readFile(path.join(process.cwd(), "prompts", fileName), "utf8");
  } catch (error) {
    return null;
  }
}

/**
 * Превращает техническую ошибку модели в понятное человеку сообщение.
 * Секретов не раскрывает: ключ вырезается в lib/ai.js.
 */
function modelErrorMessage(error) {
  const status = Number(error && error.status) || 0;
  const text = String((error && error.message) || "");
  const detail = text.replace(/^Model API error \d+:\s*/, "").trim().slice(0, 200);
  const model = (error && error.model) || "";

  if (/is not configured/.test(text)) {
    const keyName = (text.match(/([A-Z0-9_]+) is not configured/) || [])[1];
    return (
      "На сервере не задан ключ API" +
      (keyName ? " (" + keyName + ")" : "") +
      ". Добавьте его в переменных окружения Vercel и сделайте Redeploy."
    );
  }
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|invalid api key/i.test(text)) {
    return "Ключ API отклонён провайдером. Проверьте ключ и его права.";
  }
  if (status === 429 || /quota|RESOURCE_EXHAUSTED|rate limit/i.test(text)) {
    const provider = (error && error.provider) || "провайдера";
    return (
      "Исчерпана квота " + provider + " — функция уже перебрала все доступные модели. " +
      "Квота обычно обновляется в течение суток. Чтобы работать сразу, подключите другой API: " +
      "AI_PROVIDER=groq и GROQ_API_KEY в переменных Vercel, затем Redeploy."
    );
  }
  if (status === 404 || /NOT_FOUND|no longer available/i.test(text)) {
    return (
      "Модель " + (model || "из настроек") + " недоступна. Выберите другую в GEMINI_MODEL " +
      "или OPENAI_MODEL — список доступных смотрите на /api/health."
    );
  }
  if (status === 504) {
    return "Модель не ответила за отведённое время. Повторите запрос.";
  }
  if (status === 503) {
    return "Все доступные модели перегружены (503). Повторите через минуту.";
  }
  if (status === 400) {
    const tail = detail.replace(/[.\s]+$/, "");
    return "Провайдер отклонил запрос (400)" + (tail ? ": " + tail : "") + ".";
  }
  return (
    "AI-сервис недоступен" +
    (status ? " (HTTP " + status + ")" : "") +
    (detail ? ": " + detail : "") +
    "."
  );
}

/* ---------------------------------------------------------
 * Утилиты: обрезка строк и извлечение JSON.
 * ------------------------------------------------------- */
function shortString(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, SHORT_FIELD_MAX);
}

/** Убирает ```json … ``` и вырезает первый JSON-объект из ответа. */
function extractJson(raw) {
  let text = String(raw || "").trim();

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    text = fenced[1].trim();
  }

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    text = text.slice(start, end + 1);
  }
  return text;
}

function stringList(value, limit) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item) => typeof item === "string" && item.trim() !== "")
    .slice(0, limit)
    .map((item) => item.trim().slice(0, 400));
}

/**
 * Проверяет структуру ответа модели.
 * Возвращает нормализованный объект или null, если структура неверная.
 */
function validateModelResult(data) {
  if (!data || typeof data !== "object") {
    return null;
  }

  // Модель может сама сообщить, что входные данные не похожи на идею
  if (data.valid === false) {
    return {
      valid: false,
      error:
        typeof data.error === "string" && data.error.trim()
          ? data.error.trim().slice(0, 400)
          : "Модель не смогла оценить идею. Уточните описание."
    };
  }

  if (!data.scores || typeof data.scores !== "object") {
    return null;
  }

  const scores = {};
  for (const key of CRITERIA) {
    const item = data.scores[key];
    if (!item || typeof item !== "object") {
      return null;
    }

    const rawScore = Number(item.score);
    if (!Number.isFinite(rawScore) || rawScore < 1 || rawScore > 10) {
      return null;
    }

    scores[key] = {
      // Приводим к целому: модель иногда присылает 7.0 или 7.5
      score: Math.min(10, Math.max(1, Math.round(rawScore))),
      comment: typeof item.comment === "string" ? item.comment.trim().slice(0, 600) : ""
    };
  }

  return {
    valid: true,
    idea_title:
      typeof data.idea_title === "string" && data.idea_title.trim()
        ? data.idea_title.trim().slice(0, 120)
        : "Без названия",
    scores,
    strengths: stringList(data.strengths, 6),
    weaknesses: stringList(data.weaknesses, 6),
    recommendations: stringList(data.recommendations, 6),
    similar_existing: stringList(data.similar_existing, 8),
    verdict: typeof data.verdict === "string" ? data.verdict.trim().slice(0, 800) : ""
  };
}

/* ---------------------------------------------------------
 * Обработчик запроса
 * ------------------------------------------------------- */
export default async function handler(req, res) {
  // Только POST
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ valid: false, error: "Метод не поддерживается. Используйте POST." });
  }

  try {
    // Vercel обычно уже распарсил JSON, но поддержим и строку
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch (error) {
        return res.status(400).json({ valid: false, error: "Некорректный JSON в запросе." });
      }
    }
    if (!body || typeof body !== "object") {
      return res.status(400).json({ valid: false, error: "Пустой запрос." });
    }

    const description = typeof body.description === "string" ? body.description.trim() : "";

    if (description.length < DESCRIPTION_MIN) {
      return res.status(400).json({
        valid: false,
        error: `Описание слишком короткое: минимум ${DESCRIPTION_MIN} символов.`
      });
    }
    if (description.length > DESCRIPTION_MAX) {
      return res.status(400).json({
        valid: false,
        error: `Описание слишком длинное: максимум ${DESCRIPTION_MAX} символов.`
      });
    }

    const payload = {
      title: shortString(body.title),
      audience: shortString(body.audience),
      monetization: shortString(body.monetization),
      region: shortString(body.region)
    };

    // Собираем сообщение для модели: пустые поля не отправляем
    const userMessage = [
      payload.title ? `Название: ${payload.title}` : null,
      `Описание идеи: ${description}`,
      payload.audience ? `Целевая аудитория: ${payload.audience}` : null,
      payload.monetization ? `Монетизация: ${payload.monetization}` : null,
      payload.region ? `Страна/регион: ${payload.region}` : null
    ]
      .filter(Boolean)
      .join("\n");

    const system = (await readPrompt("system-evaluate.txt")) || SYSTEM_PROMPT_FALLBACK;

    let modelResult = null;
    let result = null;

    // Обе попытки делят один дедлайн: иначе две полные цепочки моделей
    // могли бы выйти за maxDuration функции и превратиться в 504.
    const deadline = Date.now() + 45000;

    for (let attempt = 1; attempt <= 2 && !result; attempt += 1) {
      if (attempt > 1 && deadline - Date.now() < 2000) {
        break;
      }
      try {
        modelResult = await callModel(system, [{ role: "user", content: userMessage }], {
          json: true,
          temperature: attempt === 1 ? 0.3 : 0.1,
          maxTokens: 4096,
          deadline
        });
      } catch (modelError) {
        console.error("evaluate: model call failed", modelError.message);
        const noKey = /is not configured/.test(String(modelError.message || ""));
        return res.status(noKey ? 500 : 502).json({
          valid: false,
          code: noKey ? "NO_KEY" : "MODEL_ERROR",
          error: modelErrorMessage(modelError)
        });
      }

      try {
        result = validateModelResult(JSON.parse(extractJson(modelResult.text)));
      } catch (parseError) {
        result = null;
      }

      if (!result) {
        console.error("evaluate: bad model output, attempt", attempt, modelResult.provider, modelResult.model);
      }
    }

    if (!result) {
      return res.status(502).json({
        valid: false,
        error: "Модель вернула ответ в неверном формате. Попробуйте ещё раз."
      });
    }

    console.log("evaluate: ok via", modelResult.provider, modelResult.model);
    return res.status(200).json(result);
  } catch (error) {
    console.error("evaluate: unexpected error", error);
    return res.status(500).json({
      valid: false,
      error: "Внутренняя ошибка сервера. Попробуйте позже."
    });
  }
}
