# StartupEval — интеллектуальный сайт для оценки стартап-идей

Учебный проект по дисциплине «ИКТ», Университет Нархоз, Школа цифровых технологий.
Статический сайт на HTML/CSS/vanilla JS + serverless-функции Vercel, которые обращаются
к языковой модели. Провайдер выбирается переменными окружения: Google Gemini по умолчанию,
либо любой OpenAI-совместимый API (Groq, OpenRouter, DeepSeek, Mistral, OpenAI).
Без фреймворков, сборщиков и базы данных.

**Страницы:** главная, оценка идеи, аналитика, ментор, о проекте.

---

## 1. Структура проекта

```
site/
├── index.html            # Главная: hero, 3 шага, видео, критерии
├── evaluate.html         # Форма оценки + результат
├── analytics.html        # Методика + таблица проверки достоверности
├── mentor.html           # Чат-бот «Ментор стартапов»
├── about.html            # О проекте, авторы, этика
├── css/style.css         # Единая тема на CSS-переменных
├── js/
│   ├── common.js         # Header, footer, меню, музыка, заглушки медиа
│   ├── evaluate.js       # Валидация формы, /api/evaluate, радар Chart.js
│   ├── analytics.js      # Таблица, фильтры, сортировка, графики
│   └── mentor.js         # Чат, история, индикатор «печатает…»
├── data/
│   ├── validation.json   # 10 кейсов для проверки методики
│   └── demo-results.json # Демо-оценки на случай недоступности API
├── assets/
│   ├── images/           # hero.jpg, pitch-poster.jpg (пока пусто)
│   ├── audio/            # bg.mp3 (пока пусто)
│   └── video/            # pitch.mp4 (пока пусто)
├── api/
│   ├── evaluate.js       # POST → модель → строгий JSON
│   ├── chat.js           # POST → модель → { reply }
│   └── health.js         # GET  → диагностика ключа и моделей
├── lib/
│   └── ai.js             # callModel(): Gemini + OpenAI-совместимые API
├── prompts/
│   ├── system-evaluate.txt
│   └── system-mentor.txt
├── vercel.json           # includeFiles для prompts + no-store для /api
├── package.json          # type: module (нужен для ESM в api/*.js)
└── README.md
```

> Проект лежит **в корне репозитория**, а не в подпапке `startup-eval/`, чтобы GitHub Pages
> сразу отдавал сайт по адресу `https://<логин>.github.io/<репозиторий>/`.

### Что нужно заменить перед защитой

| Где | Что заменить |
| --- | --- |
| `js/common.js` → `FOOTER_INFO` | Фамилия Имя, группа `[ОП]` |
| `about.html` | Авторы, группа, список литературы (TODO-блок) |
| `analytics.html` | Тексты «TODO» в методике и выводах |
| `data/validation.json` | Реальные баллы вместо условных, комментарии вместо `TODO` |
| `assets/…` | hero.jpg, bg.mp3, pitch.mp4, pitch-poster.jpg |

### Медиа: что положить и в каком формате

Файлы кладутся на свои места — **код править не нужно**, заглушки исчезнут сами
(`js/common.js` скрывает подпись, когда файл реально загрузился).

| Файл | Формат | Где используется |
| --- | --- | --- |
| `assets/images/hero.jpg` | JPEG, 4:3, 1600×1200, до 400 КБ | первый экран главной |
| `assets/images/pitch-poster.jpg` | JPEG, 16:9, 1280×720 | постер видео |
| `assets/video/pitch.mp4` | MP4, H.264+AAC, 16:9, 30–60 с, до 10–15 МБ | секция «Питч проекта» |
| `assets/audio/bg.mp3` | MP3, 128 кбит/с, 1–3 мин, без вокала, до 3 МБ | панель музыки внизу |

Подготовка изображений и видео (ImageMagick и ffmpeg):

```bash
magick исходник.png -resize 1600x1200^ -gravity center -extent 1600x1200 -quality 82 assets/images/hero.jpg
magick исходник.png -resize 1280x720^  -gravity center -extent 1280x720  -quality 82 assets/images/pitch-poster.jpg
ffmpeg -i исходник.mov -vf "scale=1280:-2" -c:v libx264 -pix_fmt yuv420p \
       -crf 26 -preset slow -c:a aac -b:a 96k -movflags +faststart assets/video/pitch.mp4
ffmpeg -i исходник.wav -c:a libmp3lame -b:a 128k -ar 44100 assets/audio/bg.mp3
```

Бесплатная музыка с легальной лицензией: Pixabay Music, Mixkit, Free Music Archive
(берите CC0 или «free for commercial use», источник укажите в «О проекте»).
Видео проще всего записать как скринкаст сайта с закадровым голосом (OBS Studio).

Если файла нет — сайт показывает аккуратную градиентную заглушку, а не «битую» картинку.

---

## 2. Локальный запуск

### Вариант А. Просто посмотреть вёрстку (без AI)

Любой статический сервер из корня проекта:

```bash
python3 -m http.server 8000
# открыть http://localhost:8000
```

Кнопки оценки в этом режиме покажут демо-результат и плашку «Демо-режим» — это ожидаемо,
потому что `/api/evaluate` существует только на Vercel.

### Вариант Б. С работающим AI (нужен ключ)

```bash
npm i -g vercel          # один раз
cd site
vercel dev               # http://localhost:3000
```

`vercel dev` поднимает и статику, и функции из `api/`. Ключ берётся из `.env` (файл в `.gitignore`):

```bash
# .env — вариант с Gemini
GEMINI_API_KEY=ваш_ключ
GEMINI_MODEL=gemini-3.8-flash   # необязательно
```

Или с любым OpenAI-совместимым API — достаточно двух строк:

```bash
# .env — вариант с Groq (бесплатный ключ: console.groq.com/keys)
AI_PROVIDER=groq
GROQ_API_KEY=ваш_ключ
```

Необязательные переопределения: `OPENAI_MODEL`, `OPENAI_BASE_URL`,
общий ключ `OPENAI_API_KEY`. Подробности — в разделе «Другой провайдер».

---

## 3. Получить API-ключ Gemini

1. Откройте [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Войдите в Google-аккаунт → **Create API key**.
3. Скопируйте ключ (начинается на `AIza…`). Он показывается один раз — сохраните в менеджере паролей.
4. Не вставляйте ключ в HTML/JS и не коммитьте в git: он должен жить только в переменных окружения.

Бесплатного лимита Gemini хватает для демонстрации проекта на защите.

### Если квота Gemini закончилась (ошибка 429)

Бесплатный лимит Gemini быстро расходуется и часто недоступен в Казахстане.
Самый простой резерв — **Groq**: бесплатный ключ, без карты, ответы за секунду.

1. Откройте [console.groq.com/keys](https://console.groq.com/keys) → **Create API Key**.
2. Vercel → **Settings → Environment Variables** → добавьте:
   - `AI_PROVIDER` = `groq`
   - `GROQ_API_KEY` = ваш ключ
3. **Deployments → ⋯ → Redeploy**.
4. Проверьте: `https://<project>.vercel.app/api/health` → должно быть
   `"provider": "groq"`, `"keyValid": true`.

Код менять не нужно — `lib/ai.js` сам переключится. `GEMINI_*` можно оставить:
при `AI_PROVIDER=groq` они игнорируются, и вернуться к Gemini можно, поменяв
одну переменную обратно.

---

## 4. Залить на GitHub

```bash
cd site
git init                     # если репозиторий ещё не создан
git add .
git commit -m "feat: StartupEval site"
git branch -M main
git remote add origin git@github.com:USER/REPO.git
git push -u origin main
```

Проверьте, что `.env` **не** попал в коммит:

```bash
git ls-files | grep -i env
# вывод должен быть пустым
```

### GitHub Pages (только статика, без AI)

`Settings → Pages → Source: Deploy from a branch → main / (root)`.
Сайт откроется на `https://USER.github.io/REPO/`.
Функции `/api/*` там не работают, поэтому страница оценки будет показывать демо-пример.
Для полноценной работы нужен Vercel.

---

## 5. Деплой на Vercel

1. Зарегистрируйтесь на [vercel.com](https://vercel.com) через GitHub.
2. **Add New → Project → Import Git Repository** → выберите репозиторий.
3. Framework Preset: **Other**. Build Command и Output Directory оставьте пустыми,
   Root Directory — корень репозитория (если проект в подпапке, укажите её).
4. **Environment Variables** → добавьте один из наборов:
   - Gemini: `GEMINI_API_KEY` (+ `GEMINI_MODEL`, необязательно);
   - Groq: `AI_PROVIDER=groq`, `GROQ_API_KEY`;
   - другой OpenAI-совместимый API: `AI_PROVIDER=openai|openrouter|deepseek|mistral`
     и соответствующий ключ (см. раздел «Другой провайдер»).
5. **Deploy**. Через минуту сайт будет на `https://<project>.vercel.app`.
6. Любой `git push` в `main` автоматически запускает новый деплой.

### Проверить, что API работает

```bash
curl -s -X POST https://<project>.vercel.app/api/evaluate \
  -H "Content-Type: application/json" \
  -d '{"description":"B2B-сервис для кофеен Казахстана: прогноз закупок по погоде и чекам, подписка 25000 тенге за точку, MVP за 2 месяца."}' \
  | head -c 600
```

Ожидаемо: JSON с `"valid": true` и шестью критериями. Если пришло
`{"valid":false,"error":"AI-сервис временно недоступен…"}` — смотрите логи:
**Vercel → Project → Logs** (или `vercel logs`). Частые причины: ключ не добавлен,
ключ добавлен в Preview, а не в Production, исчерпана квота, неверное имя модели.

Чат проверяется так:

```bash
curl -s -X POST https://<project>.vercel.app/api/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Как проверить спрос до MVP?"}]}'
```

---

## 6. Если ключ утёк

1. **Сразу отзовите ключ** в [Google AI Studio](https://aistudio.google.com/app/apikey) → Delete.
2. Создайте новый и обновите `GEMINI_API_KEY` в Vercel (**Settings → Environment Variables**)
   и локально в `.env`.
3. Сделайте **Redeploy** (переменные применяются только к новым деплоям).
4. Если ключ попал в git-историю — удалите его из истории (`git filter-repo`) или
   пересоздайте репозиторий: старые коммиты остаются доступными.
5. Проверьте биллинг Google Cloud: на бесплатном ключе ущерб обычно нулевой, но лимит мог
   быть израсходован.

Профилактика: ключ только в переменных окружения, `.env` в `.gitignore`,
`git grep -i "AIza"` перед пушем.

---

## 7. Как устроена оценка

1. `evaluate.js` проверяет описание (20–2000 символов) и отправляет POST на `/api/evaluate`.
2. `api/evaluate.js` обрезает поля до 300 символов, читает `prompts/system-evaluate.txt`
   и вызывает `callModel(system, messages)`.
3. Gemini возвращает JSON (`responseMimeType: application/json`, `temperature: 0.3`).
   Функция убирает возможные ```` ```json ```` обёртки, парсит и валидирует структуру:
   шесть критериев, балл 1–10, массивы строк.
4. Браузер считает итог сам, по фиксированным весам:
   `0.25·рынок + 0.20·уникальность + 0.15·реализуемость + 0.20·монетизация + 0.10·масштабируемость + 0.10·риски`,
   округляя до одного знака.
5. Если API недоступен (нет функции, 5xx, сеть) — подгружается случайный пример из
   `data/demo-results.json` и показывается плашка «Демо-режим».

### Отказоустойчивость и смена модели

Если провайдер отвечает `404` (модель снята с поддержки), `429` (квота модели),
`500` или `503` (перегрузка), функция автоматически пробует резервные модели:
`gemini-3.7-flash` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-flash-latest` →
`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-flash-lite-latest` →
`gemini-2.5-flash-lite` (константа `GEMINI_FALLBACKS` в `lib/ai.js`).

Важно: у бесплатного Gemini квота считается **отдельно для каждой модели**, поэтому при `429`
следующая модель часто отвечает нормально. Lite-модели обычно имеют более щедрый лимит.
`GEMINI_MODEL` всегда имеет приоритет и ставится первым в цепочке.

На одну попытку отводится 12 секунд, на всю цепочку — 32 секунды (`maxDuration: 60` в `vercel.json`).
Каждая попытка дополнительно ограничена остатком бюджета, поэтому функция не дойдёт до 504.
Это защищает от платформенного таймаута 504: если модели не ответили вовремя, клиент получит
понятную ошибку, а не пустую страницу.

Для ускорения у Gemini отключаются «размышления»: `generationConfig.thinkingConfig.thinkingBudget = 0`.
Если конкретная модель не поддерживает параметр, функция автоматически повторяет запрос без него
(Google отвечает общим `400 Request contains an invalid argument`).

### Диагностика: /api/health

```bash
curl -s https://<project>.vercel.app/api/health | python3 -m json.tool
```

Эндпоинт ничего не генерирует (квота не тратится) и возвращает:

```json
{
  "provider": "groq",
  "label": "Groq",
  "model": "llama-3.3-70b-versatile",
  "keyVar": "GROQ_API_KEY",
  "detectedProviders": ["gemini", "groq"],
  "keyConfigured": true,
  "keyValid": true,
  "modelAvailable": true,
  "models": ["llama-3.3-70b-versatile", "..."],
  "modelsTotal": 18,
  "error": null
}
```

- `provider` — какой провайдер реально используется сейчас;
- `detectedProviders` — для каких провайдеров в окружении есть ключи
  (помогает понять, почему выбран не тот);
- `keyValid: false` — ключ неверный;
- `modelAvailable: false` — модели из настроек нет у провайдера, выберите из `models`.

### Другой провайдер (OpenAI-совместимый API)

Модель вызывается через `lib/ai.js` → `callModel(system, messages, options)`.
Провайдер и модель задаются переменными окружения, код менять не нужно:

| `AI_PROVIDER` | Переменная с ключом | Модель по умолчанию | Особенности |
| --- | --- | --- | --- |
| `gemini` (по умолчанию) | `GEMINI_API_KEY` | `gemini-3.8-flash` | бесплатный tier, но квота быстро кончается |
| `groq` | `GROQ_API_KEY` | `llama-3.3-70b-versatile` | бесплатно, без карты, очень быстро |
| `openrouter` | `OPENROUTER_API_KEY` | `meta-llama/llama-3.3-70b-instruct` | много моделей, есть `:free` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` | очень дёшево, платно |
| `mistral` | `MISTRAL_API_KEY` | `mistral-small-latest` | есть бесплатный tier |
| `openai` | `OPENAI_API_KEY` | `gpt-4o-mini` | эталон, дороже |

Минимальная настройка — две переменные:

```bash
AI_PROVIDER=groq
GROQ_API_KEY=...
```

Переопределения (необязательно):

```bash
OPENAI_MODEL=llama-3.1-8b-instant        # другая модель у того же провайдера
OPENAI_BASE_URL=https://api.groq.com/openai/v1   # свой шлюз или прокси
```

Что важно знать:

- `OPENAI_API_KEY` работает как общий ключ для любого профиля из таблицы;
- для оценки (`/api/evaluate`) запрашивается JSON-режим (`response_format: json_object`);
  если провайдер его не поддерживает, функция автоматически повторяет запрос без него —
  промпт всё равно требует JSON, а `evaluate.js` убирает лишние обёртки;
- для чата JSON не нужен;
- при явном `AI_PROVIDER` остальные ключи игнорируются;
- если `AI_PROVIDER` не задан: сначала берётся Gemini (при наличии ключа), иначе —
  первый найденный ключ OpenAI-совместимого провайдера;
- проверка конфигурации и списка моделей — `GET /api/health`.

### Сменить провайдера вручную

Вся интеграция сосредоточена в `lib/ai.js`: `requestGemini()` и `requestOpenAI()`.
Новый OpenAI-совместимый провайдер добавляется одной записью в `OPENAI_PRESETS`
(адрес, модель, имя переменной с ключом) — валидация и промпты не меняются.

---

## 8. Защита от злоупотреблений

- Только `POST`; на остальные методы — `405`.
- Описание: 20–2000 символов; остальные поля обрезаются до 300.
- Чат: максимум 10 сообщений, каждое до 1000 символов, роли ограничены `user`/`assistant`.
- Ключ не покидает сервер, ошибки модели логируются без ключа.
- Весь текст из ответов вставляется через `textContent` — XSS через ответ модели невозможен.

Для публичного проекта имеет смысл дополнительно включить квоты в Google Cloud
и/или rate limit на Vercel (например, Vercel KV или middleware).

---

## 9. Ограничения и этика

ИИ может ошибаться и не проверяет факты. Оценка — инструмент первичного скрининга,
она не заменяет экспертов и Due Diligence. Данные пользователя не сохраняются в базу:
описание уходит в API модели только для формирования ответа.

---

## 10. Частые проблемы

Если вместо оценки показывается один и тот же сохранённый пример — это демо-режим.
Баннер над результатом теперь пишет причину. Что делать по тексту баннера:

| Текст баннера / симптом | Причина и решение |
| --- | --- |
| «Функция /api/evaluate не найдена (404)» | Сайт открыт на GitHub Pages (там нет серверных функций) или папка `api/` не попала в деплой |
| «Деплой закрыт защитой Vercel (HTTP 401)» | Открыта preview-ссылка (`project-<hash>-user.vercel.app`) с включённой Deployment Protection. Используйте домен Production или отключите защиту |
| «На сервере не задан ключ API» | Переменной нет в нужном окружении (Production) или после её добавления не сделан Redeploy. Имя переменной указано в тексте ошибки |
| «Ключ API отклонён провайдером» | Ключ удалён, скопирован с пробелом или относится к другому проекту — создайте новый |
| «Исчерпана квота… перебрала все доступные модели» | Лимит у всех моделей Gemini сразу (обычно обновляется за сутки). Быстрое решение: `AI_PROVIDER=groq` + `GROQ_API_KEY` → Redeploy |
| «Все доступные модели перегружены (503)» | Провайдер перегружен; функция уже перебрала резервные модели. Повторите через минуту |
| «Модель не ответила за отведённое время» | Таймаут 12 с на попытку и 32 с на весь запрос; обычно сеть или перегрузка провайдера |
| «Ключ API отклонён провайдером» | Неверный/удалённый ключ или нет прав на модель |
| «Модель недоступна… GEMINI_MODEL» | В `GEMINI_MODEL` опечатка или модель не открыта для ключа; удалите переменную, чтобы взялось `gemini-3.8-flash` |
| «Ошибка сервера (HTTP 500)» без деталей | Смотрите логи: Vercel → Project → Logs |
| Пустая таблица аналитики | Открыли `index.html` через `file://` — нужен локальный сервер |
| Музыка пишет «Нет файла» | Не добавлен `assets/audio/bg.mp3` |
| Chart.js не рисуется | CDN заблокирован; сайт продолжает работать без графиков |
| `Permission denied (publickey)` при push | Remote на HTTPS или ключ не добавлен в GitHub: `git remote set-url origin git@github.com:USER/REPO.git` |

### Быстрая диагностика на Vercel

0. Проверяйте **Production-домен** (`https://<project>.vercel.app` из раздела Domains), а не
   preview-ссылку вида `https://<project>-<hash>-<user>.vercel.app`: у preview по умолчанию
   включена защита Vercel Authentication и запросы без логина получают `401 Protected deployment`.
   Для тестов из терминала есть `vercel curl <url>` или заголовок `x-vercel-protection-bypass`
   с секретом из Settings → Deployment Protection.
1. Откройте `https://<project>.vercel.app/api/evaluate` в браузере.
   Должно быть `{"valid":false,"error":"Метод не поддерживается. Используйте POST."}` (HTTP 405).
   Если 404 — функции нет в деплое, проверьте Root Directory и папку `api/`.
2. `Vercel → Settings → Environment Variables`: ключ нужного провайдера должен быть
   в **Production** (или во всех окружениях), без кавычек и пробелов.
3. `Deployments → ⋯ → Redeploy` — переменные применяются только к новым деплоям.
4. `Vercel → Logs` (или `vercel logs <url>`) — там видно точную ошибку провайдера.
5. `GET /api/health` — покажет `provider`, `keyVar`, `keyValid`, `modelAvailable`
   и какие ключи вообще обнаружены.

