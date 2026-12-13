# KodaDesk

Десктоп- и веб-трекер инженерных проектов (альтернатива Jira) с интеграцией **OpenCode**, AI-декомпозицией задач, трекингом прогресса и трёхрежимным AI-пайплайном разработки.

## Ключевые возможности

- **Канбан-доска и плотный бэклог** — drag-and-drop по статусам, оценка Story Points, чек-листы подзадач, палитра команд `⌘K / Ctrl+K`.
- **Асинхронный OpenCode lifecycle** — запуск задач в локальном `opencode serve`, шлюзе OpenCode Zen или через встроенный AI-движок с поддержкой:
  - идемпотентных повторных отправок (`idempotencyKey`),
  - явной отмены выполнения (`/api/opencode/cancel` и `AbortController`),
  - настраиваемого таймаута (`5–120 сек`),
  - повторного запуска (`Повторить`) после ошибки или отмены,
  - привязки к репозиторию (`workspacePath`) и Git-ветке (`gitBranch`).
- **3-режимный AI-пайплайн** — сквозной цикл *«01. Идеи и задачи → 02. Решения и варианты → 03. Фидбек и тестирование»* с привязкой к задачам и сохранением сессий в Firestore.
- **Экспорт и резервное копирование** — выгрузка таблицы задач в **CSV** (UTF-8 BOM для Excel), полный **JSON-бэкап** проекта (задачи, отчёты, OpenCode-сессии, пайплайн-раны) и импорт задач из JSON-бэкапа.
- **Десктоп-приложение (Electron)** — локальный Express-сервер внутри Electron для Windows, macOS и Linux.

---

## Быстрый старт в браузере (Development)

Требования: **Node.js 22+**.

```bash
# 1. Установка зависимостей
npm install --legacy-peer-deps

# 2. Настройка переменных окружения
cp .env.example .env
# Укажите GEMINI_API_KEY в .env (для встроенного AI)

# 3. Запуск dev-сервера (Express + Vite на порту 3000)
npm run dev
```

После запуска откройте `http://localhost:3000`.

### Локальный сервер OpenCode (опционально)

Для работы в режиме «Локальный OpenCode Server» запустите на машине:

```bash
opencode serve --port 4096 --hostname 127.0.0.1
```

И выберите режим **Локальный OpenCode Server** на вкладке «Провайдер OpenCode».

---

## Сборка и запуск Desktop-версии (Electron)

Desktop-обёртка (`electron/main.cjs`) автоматически поднимает локальный сервер `electron/server.cjs` на `127.0.0.1` (предпочитая порт `3000` для корректной работы Firebase Google Auth) и открывает окно приложения.

```bash
# 1. Сборка фронтенда (dist/)
npm run build

# 2. Сборка CommonJS-бандла сервера (electron/server.cjs)
npm run build:server

# 3. Установка Electron и сборка установщика (опционально)
npm install --no-save --legacy-peer-deps electron electron-builder
npx electron-builder --config electron-builder.yml --linux --publish never
# Для Windows: --win | Для macOS: --mac
```

### Переменные окружения в Desktop-приложении

Desktop-версия читает переменные из файла `kodadesk.env` в системной директории `userData`:
- **Windows:** `%APPDATA%\kodadesk\kodadesk.env`
- **macOS:** `~/Library/Application Support/kodadesk/kodadesk.env`
- **Linux:** `~/.config/kodadesk/kodadesk.env`

---

## Переменные окружения (`.env`)

| Переменная | Обязательность | Описание |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Для встроенного AI | Серверный ключ Google Gemini API (не передаётся в браузер) |
| `APP_URL` | Опционально | Базовый URL приложения (по умолчанию `http://localhost:3000`) |
| `PORT` | Опционально | Порт Express-сервера (по умолчанию `3000`) |
| `KODADESK_HOST` | Опционально | Хост биндинга сервера (по умолчанию `0.0.0.0`) |
| `OPENCODE_API_KEY` | Опционально | Bearer-токен для шлюза OpenCode Zen / OpenAI-compatible |
| `OPENCODE_SERVER_USERNAME` | Опционально | Логин Basic Auth для локального `opencode serve` |
| `OPENCODE_SERVER_PASSWORD` | Опционально | Пароль Basic Auth для локального `opencode serve` |

---

## Структура Firebase и Security Rules

Схема коллекций описана в `firebase-blueprint.json`, правила доступа — в `firestore.rules`.

### Коллекции Firestore

- `/users/{userId}` — профиль пользователя (доступен только владельцу; `list` и `delete` запрещены).
- `/users/{userId}/settings/{settingId}` — настройки провайдера OpenCode (`mode`, `serverUrl`, `providerId`, `modelId`, `workspacePath`, `gitBranch`, `timeoutMs`, `autoSyncProgress`).
- `/projects/{projectId}` — проекты пользователя.
- `/projects/{projectId}/tasks/{taskId}` — задачи спринта и статус OpenCode.
- `/projects/{projectId}/progressReports/{reportId}` — неизменяемые AI-снимки состояния спринта (`allow update: if false`).
- `/projects/{projectId}/opencodeSessions/{sessionId}` — журнал OpenCode-сессий (терминальные статусы `completed`, `failed`, `cancelled` заблокированы от перезаписи).
- `/projects/{projectId}/pipelineRuns/{runId}` — сохранённые сессии 3-режимного AI-пайплайна.

### Проверка и деплой правил

```bash
# Проверка правил линтером безопасности Firebase
npx eslint firestore.rules

# Деплой правил через Firebase CLI (при локальной работе с Firebase)
firebase deploy --only firestore:rules
```

---

## Тестирование и CI/CD

```bash
# Проверка типов TypeScript
npm run lint

# Запуск unit- и интеграционных тестов (доменная логика, HTTP API, инварианты Firestore Rules)
npm test

# Проверка правил безопасности Firestore
npx eslint firestore.rules
```

### GitHub Actions

- **`.github/workflows/ci.yml`** — при каждом `push` / `pull_request` выполняет `tsc --noEmit`, `npm test`, `eslint firestore.rules`, `npm run build` и `npm run build:server`.
- **`.github/workflows/desktop-build.yml`** — матричная сборка десктопных установщиков для **Linux** (`.AppImage`, `.deb`), **Windows** (`.exe`) и **macOS** (`.dmg`, `.zip`) с автоматической публикацией в GitHub Releases при пуше тега `v*`.
