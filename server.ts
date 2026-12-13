import express from 'express';
import type { Express, Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  clampOpenCodeTimeout,
  createIdempotentDispatchRegistry,
  createOpenCodeCancelledError,
  extractJsonObject,
  formatAiHttpError,
  isCancelledError,
  isTransientAiError,
  validateSafeOpenCodeUrl,
  type IdempotentDispatchRegistry,
} from './server/opencodeLifecycle.ts';

dotenv.config();

const resolveServerDir = (): string => {
  if (process.env.KODADESK_APP_DIR) {
    return path.resolve(process.env.KODADESK_APP_DIR);
  }
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // Fallback for CommonJS bundle in Electron desktop builds
  }
  return process.cwd();
};

const __dirname = resolveServerDir();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.KODADESK_HOST || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createOpenCodeCancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createOpenCodeCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createOpenCodeCancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(message));
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createOpenCodeCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function generateWithRetry(params: {
  contents: string;
  config?: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ text: string; modelLabel: string }> {
  if (params.signal?.aborted) {
    throw createOpenCodeCancelledError();
  }
  const ai = getGeminiClient();
  const attemptTimeoutMs = clampOpenCodeTimeout(params.timeoutMs, 22000);
  const candidates = [
    { model: 'gemini-4-hydrogen', label: 'Встроенный AI (Gemini 4 Hydrogen)', retries: 2 },
    { model: 'gemini-3.5-flash-lite', label: 'Встроенный AI (Gemini 3.5 Flash Lite)', retries: 1 },
  ];

  let lastError: unknown;
  for (const candidate of candidates) {
    for (let attempt = 0; attempt < candidate.retries; attempt++) {
      if (params.signal?.aborted) {
        throw createOpenCodeCancelledError();
      }
      try {
        const effectiveConfig =
          candidate.model === 'gemini-4-hydrogen' && !params.config?.thinkingConfig
            ? {
                ...(params.config || {}),
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              }
            : params.config;

        const response = await withTimeout(
          ai.models.generateContent({
            model: candidate.model,
            contents: params.contents,
            config: effectiveConfig,
          }),
          attemptTimeoutMs,
          'Таймаут ожидания ответа от AI-модели.',
          params.signal,
        );
        return {
          text: response.text || '',
          modelLabel: candidate.label,
        };
      } catch (err) {
        lastError = err;
        if (isCancelledError(err) || params.signal?.aborted) {
          throw createOpenCodeCancelledError();
        }
        if (!isTransientAiError(err)) {
          throw err;
        }
        if (attempt < candidate.retries - 1) {
          const delayMs = 450 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
          await sleep(delayMs, params.signal);
        }
      }
    }
  }

  throw lastError;
}

function buildOpenCodeHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const user = process.env.OPENCODE_SERVER_USERNAME;
  const pass = process.env.OPENCODE_SERVER_PASSWORD;
  if (user && pass) {
    const encoded = Buffer.from(`${user}:${pass}`).toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
  } else if (process.env.OPENCODE_API_KEY) {
    headers['Authorization'] = `Bearer ${process.env.OPENCODE_API_KEY}`;
  }
  return headers;
}

function createScopedAbortSignal(timeoutMs: number, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Таймаут ожидания ответа OpenCode.'));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(createOpenCodeCancelledError());
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw createOpenCodeCancelledError();
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function callOpenCodeText(
  mode: string,
  serverUrl: string,
  providerId: string,
  modelId: string,
  prompt: string,
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<{ text: string; sessionId: string }> {
  const parsed = validateSafeOpenCodeUrl(serverUrl);
  const cleanBase = parsed.toString().replace(/\/+$/, '');
  const headers = buildOpenCodeHeaders();
  const timeoutMs = clampOpenCodeTimeout(options?.timeoutMs, 25000);
  const scope = createScopedAbortSignal(timeoutMs, options?.signal);

  try {
    if (mode === 'local_server') {
      const createRes = await fetch(`${cleanBase}/session`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'KodaDesk AI Request' }),
        signal: scope.signal,
      });
      if (!createRes.ok) {
        const errBody = await createRes.text().catch(() => '');
        throw new Error(`OpenCode server /session error (${createRes.status}): ${errBody || createRes.statusText}`);
      }
      const sessionData = (await createRes.json()) as { id?: string };
      const sessionId = sessionData.id || `oc-${Date.now()}`;

      const msgRes = await fetch(`${cleanBase}/session/${encodeURIComponent(sessionId)}/message`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: { providerID: providerId, modelID: modelId },
          parts: [{ type: 'text', text: prompt }],
        }),
        signal: scope.signal,
      });
      if (!msgRes.ok) {
        const errBody = await msgRes.text().catch(() => '');
        throw new Error(`OpenCode server /message error (${msgRes.status}): ${errBody || msgRes.statusText}`);
      }
      const msgData = (await msgRes.json()) as {
        parts?: Array<{ type?: string; text?: string }>;
        info?: { id?: string };
      };
      const text =
        msgData.parts
          ?.filter((p) => p.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n') || JSON.stringify(msgData);
      return { text, sessionId };
    }

    // OpenCode Zen / OpenAI-compatible gateway
    const endpoint = cleanBase.endsWith('/chat/completions')
      ? cleanBase
      : `${cleanBase}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelId.includes('/') ? modelId : `${providerId}/${modelId}`,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: scope.signal,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`OpenCode Gateway error (${res.status}): ${errBody || res.statusText}`);
    }
    const data = (await res.json()) as {
      id?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content || '';
    return { text, sessionId: data.id || `zen-${Date.now()}` };
  } catch (err) {
    if (scope.wasTimedOut()) {
      throw new Error('Таймаут ожидания ответа от OpenCode-сервера.');
    }
    if (options?.signal?.aborted) {
      throw createOpenCodeCancelledError();
    }
    throw err;
  } finally {
    scope.cleanup();
  }
}

const DEFAULT_OPENCODE_CATALOG = [
  {
    providerId: 'opencode',
    providerName: 'OpenCode Zen',
    models: [
      { id: 'grok-code', name: 'Grok Code Fast', context: '256K' },
      { id: 'big-pickle', name: 'Big Pickle Reasoning', context: '200K' },
      { id: 'kimi-k2', name: 'Kimi K2 Coder', context: '128K' },
    ],
  },
  {
    providerId: 'anthropic',
    providerName: 'Anthropic (via OpenCode)',
    models: [
      { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4', context: '200K' },
      { id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet', context: '200K' },
    ],
  },
  {
    providerId: 'google',
    providerName: 'Google Gemini (Built-in & OpenCode)',
    models: [
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen (Built-in)', context: '1M' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro (OpenCode)', context: '1M' },
    ],
  },
  {
    providerId: 'openai',
    providerName: 'OpenAI (via OpenCode)',
    models: [
      { id: 'gpt-4.1', name: 'GPT-4.1', context: '1M' },
      { id: 'o4-mini', name: 'o4-mini', context: '200K' },
    ],
  },
];

export async function createApp(options?: {
  withFrontend?: boolean;
  dispatchRegistry?: IdempotentDispatchRegistry;
}): Promise<Express> {
  const app = express();
  const dispatchRegistry = options?.dispatchRegistry || createIdempotentDispatchRegistry();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'KodaDesk Server',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Probe OpenCode Server or OpenCode Zen Gateway
  app.post('/api/opencode/check', async (req: Request, res: Response) => {
    const { serverUrl = 'http://localhost:4096', mode = 'local_server' } = req.body as {
      serverUrl?: string;
      mode?: string;
    };

    if (mode === 'builtin_gemini') {
      res.json({
        ok: true,
        mode,
        reachable: true,
        message: 'Встроенный AI-движок KodaDesk активен и готов к работе.',
        catalog: DEFAULT_OPENCODE_CATALOG,
      });
      return;
    }

    try {
      const parsed = validateSafeOpenCodeUrl(serverUrl);
      const cleanBase = parsed.toString().replace(/\/+$/, '');
      const headers = buildOpenCodeHeaders();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);

      try {
        if (mode === 'local_server') {
          const probeRes = await fetch(`${cleanBase}/provider`, {
            method: 'GET',
            headers,
            signal: controller.signal,
          });
          if (!probeRes.ok) {
            res.status(502).json({
              ok: false,
              reachable: false,
              message: `Сервер OpenCode ответил со статусом ${probeRes.status}. Проверьте, что запущен \`opencode serve\`.`,
              catalog: DEFAULT_OPENCODE_CATALOG,
            });
            return;
          }
          const providerPayload = (await probeRes.json()) as {
            all?: Array<{ id: string; name?: string; models?: Record<string, { id?: string; name?: string }> }>;
          };
          const liveCatalog = Array.isArray(providerPayload.all)
            ? providerPayload.all.slice(0, 12).map((p) => ({
                providerId: p.id,
                providerName: p.name || p.id,
                models: Object.entries(p.models || {})
                  .slice(0, 10)
                  .map(([k, v]) => ({ id: v?.id || k, name: v?.name || k })),
              }))
            : DEFAULT_OPENCODE_CATALOG;

          res.json({
            ok: true,
            mode,
            reachable: true,
            message: `Подключено к локальному серверу OpenCode (${cleanBase}). Найдено провайдеров: ${liveCatalog.length}.`,
            catalog: liveCatalog.length > 0 ? liveCatalog : DEFAULT_OPENCODE_CATALOG,
          });
          return;
        }

        // zen_gateway
        const modelsRes = await fetch(`${cleanBase}/models`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        if (!modelsRes.ok) {
          res.status(502).json({
            ok: false,
            reachable: false,
            message: `OpenCode Gateway вернул статус ${modelsRes.status}. Проверьте URL шлюза.`,
            catalog: DEFAULT_OPENCODE_CATALOG,
          });
          return;
        }
        const data = (await modelsRes.json()) as { data?: Array<{ id: string }> };
        const models = (data.data || []).slice(0, 15).map((m) => ({ id: m.id, name: m.id }));
        res.json({
          ok: true,
          mode,
          reachable: true,
          message: `OpenCode Zen шлюз доступен (${cleanBase}). Моделей в каталоге: ${models.length}.`,
          catalog:
            models.length > 0
              ? [{ providerId: 'opencode', providerName: 'OpenCode Zen Live', models }, ...DEFAULT_OPENCODE_CATALOG]
              : DEFAULT_OPENCODE_CATALOG,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось подключиться к OpenCode серверу.';
      res.status(502).json({
        ok: false,
        reachable: false,
        message: `Ошибка подключения к OpenCode: ${msg}. Убедитесь, что сервер доступен с хоста приложения или переключите режим на встроенный AI.`,
        catalog: DEFAULT_OPENCODE_CATALOG,
      });
    }
  });

  // AI Automatic Task Creation / Epic Decomposition
  app.post('/api/ai/decompose-tasks', async (req: Request, res: Response) => {
    const {
      goal,
      projectName = 'Проект',
      projectKey = 'KOD',
      sprintName = 'Спринт 1',
      existingTitles = [],
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      goal?: string;
      projectName?: string;
      projectKey?: string;
      sprintName?: string;
      existingTitles?: string[];
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    if (!goal || typeof goal !== 'string' || !goal.trim()) {
      res.status(400).json({ error: 'Опишите цель или спецификацию для генерации задач.' });
      return;
    }

    const promptText = [
      `Ты — опытный Tech Lead и Engineering Manager. Декомпозируй цель на конкретные инженерные задачи для Jira-трекера.`,
      `Проект: ${projectName} (${projectKey}), Спринт: ${sprintName}.`,
      existingTitles.length > 0
        ? `Уже существующие задачи (не дублируй их): ${existingTitles.slice(0, 20).join('; ')}`
        : '',
      `Запрос пользователя: """${goal.trim()}"""`,
      `Создай от 3 до 6 чётких задач на русском языке.`,
      `Допустимые значения type: "feature", "bug", "chore", "research".`,
      `Допустимые значения priority: "low", "medium", "high", "critical".`,
      `storyPoints: число Фибоначчи (1, 2, 3, 5, 8, 13).`,
      `Для каждой задачи добавь 2-4 практических подзадачи (subtasks) и до 3 коротких тегов (tags).`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго валидный JSON-объект формата:\n{"tasks":[{"title":"...","description":"...","type":"feature","priority":"high","storyPoints":3,"tags":["api"],"subtasks":["Шаг 1","Шаг 2"]}]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as { tasks?: unknown[] };
        res.json({
          tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
          providerUsed: `OpenCode (${providerId}/${modelId})`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    type: { type: Type.STRING, enum: ['feature', 'bug', 'chore', 'research'] },
                    priority: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
                    storyPoints: { type: Type.INTEGER },
                    tags: { type: Type.ARRAY, items: { type: Type.STRING } },
                    subtasks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['title', 'description', 'type', 'priority', 'storyPoints', 'tags', 'subtasks'],
                },
              },
            },
            required: ['tasks'],
          },
        },
      });

      const parsed = JSON.parse((text || '{"tasks":[]}').trim()) as { tasks?: unknown[] };
      res.json({
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        providerUsed: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка AI-генерации задач.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // AI Progress & Risk Tracking Analysis
  app.post('/api/ai/analyze-progress', async (req: Request, res: Response) => {
    const {
      projectName = 'Проект',
      sprintName = 'Спринт 1',
      tasks = [],
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      projectName?: string;
      sprintName?: string;
      tasks?: Array<{
        issueKey: string;
        title: string;
        status: string;
        priority: string;
        storyPoints: number;
        progressPercent: number;
        opencodeStatus: string;
      }>;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    if (!Array.isArray(tasks) || tasks.length === 0) {
      res.status(400).json({ error: 'В проекте пока нет задач для анализа прогресса.' });
      return;
    }

    const totalPoints = tasks.reduce((acc, t) => acc + (Number(t.storyPoints) || 0), 0);
    const donePoints = tasks
      .filter((t) => t.status === 'done')
      .reduce((acc, t) => acc + (Number(t.storyPoints) || 0), 0);
    const doneCount = tasks.filter((t) => t.status === 'done').length;
    const completionRate =
      totalPoints > 0
        ? Math.round((donePoints / totalPoints) * 100)
        : Math.round((doneCount / tasks.length) * 100);

    const compactList = tasks
      .slice(0, 40)
      .map(
        (t) =>
          `${t.issueKey} [${t.status}] (${t.priority}, ${t.storyPoints}sp, ${t.progressPercent}%, oc:${t.opencodeStatus}): ${t.title}`,
      )
      .join('\n');

    const promptText = [
      `Ты — AI-аналитик инженерного прогресса. Проанализируй текущее состояние проекта "${projectName}" (${sprintName}).`,
      `Всего задач: ${tasks.length}, выполнено: ${doneCount}, закрыто Story Points: ${donePoints}/${totalPoints} (${completionRate}%).`,
      `Список задач:\n${compactList}`,
      `Оцени здоровье спринта (health: "on_track" | "at_risk" | "blocked"), дай содержательное резюме (summary) на русском языке, выдели до 4 узких мест (bottlenecks) и до 4 конкретных рекомендаций (recommendations), ссылаясь на реальные ключи задач.`,
    ].join('\n\n');

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго валидный JSON:\n{"health":"on_track","summary":"...","bottlenecks":["..."],"recommendations":["..."]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as {
          health?: string;
          summary?: string;
          bottlenecks?: string[];
          recommendations?: string[];
        };
        res.json({
          health: parsed.health === 'at_risk' || parsed.health === 'blocked' ? parsed.health : 'on_track',
          completionRate,
          summary: parsed.summary || 'Анализ выполнен.',
          bottlenecks: Array.isArray(parsed.bottlenecks) ? parsed.bottlenecks.slice(0, 6) : [],
          recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations.slice(0, 6) : [],
          providerUsed: `OpenCode (${providerId}/${modelId})`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              health: { type: Type.STRING, enum: ['on_track', 'at_risk', 'blocked'] },
              summary: { type: Type.STRING },
              bottlenecks: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['health', 'summary', 'bottlenecks', 'recommendations'],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim()) as {
        health?: string;
        summary?: string;
        bottlenecks?: string[];
        recommendations?: string[];
      };

      res.json({
        health: parsed.health === 'at_risk' || parsed.health === 'blocked' ? parsed.health : 'on_track',
        completionRate,
        summary: parsed.summary || 'Анализ выполнен.',
        bottlenecks: Array.isArray(parsed.bottlenecks) ? parsed.bottlenecks.slice(0, 6) : [],
        recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations.slice(0, 6) : [],
        providerUsed: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка AI-анализа прогресса.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // AI Subtask Breakdown for a single task
  app.post('/api/ai/task-subtasks', async (req: Request, res: Response) => {
    const {
      title,
      description = '',
      type = 'feature',
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      title?: string;
      description?: string;
      type?: string;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    if (!title || !title.trim()) {
      res.status(400).json({ error: 'Требуется заголовок задачи.' });
      return;
    }

    const promptText = `Разбей задачу типа "${type}" на 3-5 чётких технических подзадач на русском языке.\nЗадача: ${title}\nОписание: ${description}`;

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго JSON: {"subtasks":["Подзадача 1","Подзадача 2"]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as { subtasks?: string[] };
        res.json({ subtasks: Array.isArray(parsed.subtasks) ? parsed.subtasks.slice(0, 8) : [] });
        return;
      }

      const { text } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subtasks: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['subtasks'],
          },
        },
      });
      const parsed = JSON.parse((text || '{"subtasks":[]}').trim()) as { subtasks?: string[] };
      res.json({ subtasks: Array.isArray(parsed.subtasks) ? parsed.subtasks.slice(0, 8) : [] });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка генерации подзадач.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Dispatch Task to OpenCode Agent / Provider (with idempotency, timeout & cancellation)
  app.post('/api/opencode/dispatch', async (req: Request, res: Response) => {
    const {
      issueKey,
      title,
      description,
      subtasks = [],
      workspacePath = '',
      gitBranch = '',
      timeoutMs,
      idempotencyKey = '',
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      issueKey?: string;
      title?: string;
      description?: string;
      subtasks?: Array<{ title: string; done: boolean }>;
      workspacePath?: string;
      gitBranch?: string;
      timeoutMs?: number;
      idempotencyKey?: string;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    if (!title || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Не передана задача для отправки в OpenCode.' });
      return;
    }

    const effectiveTimeoutMs = clampOpenCodeTimeout(timeoutMs, 25000);
    const checklist =
      Array.isArray(subtasks) && subtasks.length > 0
        ? subtasks.map((s) => `- [${s.done ? 'x' : ' '}] ${s.title}`).join('\n')
        : '- Подзадачи не заданы';

    const agentPrompt = [
      `Выполни инженерный разбор и подготовь план реализации задачи ${issueKey || 'TASK'}: ${title.trim()}`,
      workspacePath ? `Рабочая директория репозитория: ${workspacePath}` : '',
      gitBranch ? `Целевая ветка Git: ${gitBranch}` : '',
      `Описание:\n${description || 'Без дополнительного описания'}`,
      `Чек-лист:\n${checklist}`,
      `Сформируй: 1) Архитектурный план изменений по файлам, 2) Ключевые фрагменты кода/команды OpenCode CLI, 3) Критерии проверки.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const reqAbortController = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        reqAbortController.abort(createOpenCodeCancelledError());
      }
    };
    res.on('close', onClientClose);

    try {
      const { value, deduplicated } = await dispatchRegistry.run(
        idempotencyKey || undefined,
        async (signal) => {
          if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
            const ocResult = await callOpenCodeText(
              providerMode,
              serverUrl,
              providerId,
              modelId,
              agentPrompt,
              { timeoutMs: effectiveTimeoutMs, signal },
            );
            return {
              externalSessionId: ocResult.sessionId,
              output: ocResult.text,
              status: 'completed' as const,
              providerLabel: `${providerId}/${modelId}`,
            };
          }

          const { text, modelLabel } = await generateWithRetry({
            contents: agentPrompt,
            timeoutMs: effectiveTimeoutMs,
            signal,
          });

          return {
            externalSessionId: `local-ai-${Date.now()}`,
            output: text || 'План реализации сформирован.',
            status: 'completed' as const,
            providerLabel: modelLabel,
          };
        },
        reqAbortController.signal,
      );

      res.json({
        ...value,
        deduplicated,
        idempotencyKey: idempotencyKey || undefined,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка выполнения OpenCode-сессии.');
      res.status(formatted.status).json({
        error: formatted.message,
        cancelled: Boolean(formatted.cancelled),
      });
    } finally {
      res.off('close', onClientClose);
    }
  });

  // Cancel an active in-flight OpenCode dispatch by idempotencyKey
  app.post('/api/opencode/cancel', (req: Request, res: Response) => {
    const { idempotencyKey } = req.body as { idempotencyKey?: string };
    if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      res.status(400).json({ error: 'Не указан idempotencyKey для отмены.' });
      return;
    }
    const cancelled = dispatchRegistry.cancel(idempotencyKey);
    res.json({ ok: true, cancelled });
  });

  // List live sessions from local OpenCode server
  app.post('/api/opencode/sessions', async (req: Request, res: Response) => {
    const { serverUrl = 'http://localhost:4096', mode = 'local_server' } = req.body as {
      serverUrl?: string;
      mode?: string;
    };

    if (mode !== 'local_server') {
      res.json({
        ok: true,
        sessions: [],
        message: 'Удалённый список сессий доступен в режиме «Локальный OpenCode Server».',
      });
      return;
    }

    try {
      const parsed = validateSafeOpenCodeUrl(serverUrl);
      const cleanBase = parsed.toString().replace(/\/+$/, '');
      const headers = buildOpenCodeHeaders();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const listRes = await fetch(`${cleanBase}/session`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        if (!listRes.ok) {
          res.status(502).json({
            ok: false,
            sessions: [],
            message: `OpenCode /session вернул статус ${listRes.status}.`,
          });
          return;
        }
        const raw = (await listRes.json()) as Array<{
          id?: string;
          title?: string;
          time?: { created?: number; updated?: number };
        }>;
        const sessions = Array.isArray(raw)
          ? raw.slice(0, 20).map((s) => ({
              id: s.id || '',
              title: s.title || 'Без названия',
              updatedAt: s.time?.updated || s.time?.created || 0,
            }))
          : [];
        res.json({
          ok: true,
          sessions,
          message: `Загружено сессий с сервера OpenCode: ${sessions.length}.`,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось получить список сессий OpenCode.';
      res.status(502).json({ ok: false, sessions: [], message: msg });
    }
  });

  // Send follow-up instruction to an existing OpenCode session or AI thread
  app.post('/api/opencode/followup', async (req: Request, res: Response) => {
    const {
      externalSessionId = '',
      issueKey = '',
      title = '',
      previousOutput = '',
      instruction = '',
      gitBranch = '',
      timeoutMs,
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      externalSessionId?: string;
      issueKey?: string;
      title?: string;
      previousOutput?: string;
      instruction?: string;
      gitBranch?: string;
      timeoutMs?: number;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    if (!instruction.trim()) {
      res.status(400).json({ error: 'Введите уточняющую инструкцию для OpenCode.' });
      return;
    }

    const effectiveTimeoutMs = clampOpenCodeTimeout(timeoutMs, 25000);
    const reqAbortController = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        reqAbortController.abort(createOpenCodeCancelledError());
      }
    };
    res.on('close', onClientClose);

    try {
      if (providerMode === 'local_server' && externalSessionId && !externalSessionId.startsWith('local-ai-')) {
        const parsed = validateSafeOpenCodeUrl(serverUrl);
        const cleanBase = parsed.toString().replace(/\/+$/, '');
        const headers = buildOpenCodeHeaders();
        const scope = createScopedAbortSignal(effectiveTimeoutMs, reqAbortController.signal);
        try {
          const msgRes = await fetch(
            `${cleanBase}/session/${encodeURIComponent(externalSessionId)}/message`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                model: { providerID: providerId, modelID: modelId },
                parts: [{ type: 'text', text: instruction.trim() }],
              }),
              signal: scope.signal,
            },
          );
          if (!msgRes.ok) {
            const errBody = await msgRes.text().catch(() => '');
            throw new Error(`OpenCode /message error (${msgRes.status}): ${errBody || msgRes.statusText}`);
          }
          const msgData = (await msgRes.json()) as {
            parts?: Array<{ type?: string; text?: string }>;
          };
          const text =
            msgData.parts
              ?.filter((p) => p.type === 'text' && typeof p.text === 'string')
              .map((p) => p.text)
              .join('\n') || JSON.stringify(msgData);
          res.json({
            externalSessionId,
            output: text,
            status: 'completed',
            providerLabel: `${providerId}/${modelId}`,
          });
          return;
        } catch (err) {
          if (scope.wasTimedOut()) {
            throw new Error('Таймаут ожидания ответа OpenCode.');
          }
          if (reqAbortController.signal.aborted) {
            throw createOpenCodeCancelledError();
          }
          throw err;
        } finally {
          scope.cleanup();
        }
      }

      const followUpPrompt = [
        `Задача ${issueKey}: ${title}`,
        gitBranch ? `Ветка Git: ${gitBranch}` : '',
        previousOutput ? `Предыдущий вывод агента:\n${previousOutput.slice(0, 1800)}` : '',
        `Новая инструкция пользователя:\n${instruction.trim()}`,
        `Дай конкретный, структурированный инженерный ответ на русском языке.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      if (providerMode === 'zen_gateway' || providerMode === 'local_server') {
        const ocResult = await callOpenCodeText(
          providerMode,
          serverUrl,
          providerId,
          modelId,
          followUpPrompt,
          { timeoutMs: effectiveTimeoutMs, signal: reqAbortController.signal },
        );
        res.json({
          externalSessionId: ocResult.sessionId,
          output: ocResult.text,
          status: 'completed',
          providerLabel: `${providerId}/${modelId}`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: followUpPrompt,
        timeoutMs: effectiveTimeoutMs,
        signal: reqAbortController.signal,
      });
      res.json({
        externalSessionId: externalSessionId || `local-ai-${Date.now()}`,
        output: text || 'Уточнение обработано.',
        status: 'completed',
        providerLabel: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка отправки follow-up в OpenCode.');
      res.status(formatted.status).json({
        error: formatted.message,
        cancelled: Boolean(formatted.cancelled),
      });
    } finally {
      res.off('close', onClientClose);
    }
  });

  // Study open tasks and generate an ordered execution plan
  app.post('/api/ai/study-tasks', async (req: Request, res: Response) => {
    const {
      projectName = 'Проект',
      tasks = [],
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      projectName?: string;
      tasks?: Array<{
        id: string;
        issueKey: string;
        title: string;
        description: string;
        status: string;
        priority: string;
        storyPoints: number;
      }>;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    const openTasks = Array.isArray(tasks) ? tasks.filter((t) => t.status !== 'done') : [];
    if (openTasks.length === 0) {
      res.status(400).json({ error: 'Все задачи в проекте уже выполнены.' });
      return;
    }

    const compactTasks = openTasks
      .slice(0, 25)
      .map(
        (t) =>
          `ID=${t.id} | ${t.issueKey} | [${t.status}] | ${t.priority} | ${t.storyPoints}SP | ${t.title} — ${t.description.slice(0, 220)}`,
      )
      .join('\n');

    const promptText = [
      `Изучи открытые задачи проекта "${projectName}" и составь оптимальный порядок их выполнения.`,
      `Задачи:\n${compactTasks}`,
      `Для каждой задачи укажи краткую причину приоритета и первый конкретный шаг реализации.`,
    ].join('\n\n');

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго JSON:\n{"overview":"...","orderedPlan":[{"taskId":"...","issueKey":"...","rationale":"...","nextAction":"..."}]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as {
          overview?: string;
          orderedPlan?: unknown[];
        };
        res.json({
          overview: parsed.overview || 'План выполнения подготовлен.',
          orderedPlan: Array.isArray(parsed.orderedPlan) ? parsed.orderedPlan : [],
          providerUsed: `OpenCode (${providerId}/${modelId})`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overview: { type: Type.STRING },
              orderedPlan: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    taskId: { type: Type.STRING },
                    issueKey: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    nextAction: { type: Type.STRING },
                  },
                  required: ['taskId', 'issueKey', 'rationale', 'nextAction'],
                },
              },
            },
            required: ['overview', 'orderedPlan'],
          },
        },
      });
      const parsed = JSON.parse((text || '{}').trim()) as {
        overview?: string;
        orderedPlan?: unknown[];
      };
      res.json({
        overview: parsed.overview || 'План выполнения подготовлен.',
        orderedPlan: Array.isArray(parsed.orderedPlan) ? parsed.orderedPlan : [],
        providerUsed: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка анализа задач.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Pipeline Mode 1: Generate product/engineering ideas + initial tasks (KOD-6)
  app.post('/api/ai/pipeline/ideas', async (req: Request, res: Response) => {
    const {
      topic,
      constraints = '',
      projectName = 'Проект',
      existingTitles = [],
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      topic?: string;
      constraints?: string;
      projectName?: string;
      existingTitles?: string[];
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    if (!topic || !topic.trim()) {
      res.status(400).json({ error: 'Опишите проблему, гипотезу или цель для генерации идей.' });
      return;
    }

    const promptText = [
      `Ты — продуктовый архитектор и Tech Lead проекта "${projectName}".`,
      `Задача (Режим 1: Генерация идей и первичных задач): предложи ровно 3 разноплановые идеи по теме: """${topic.trim()}"""`,
      constraints.trim() ? `Ограничения и контекст: ${constraints.trim()}` : '',
      existingTitles.length > 0
        ? `Уже существующие задачи (учитывай контекст и не дублируй): ${existingTitles.slice(0, 12).join('; ')}`
        : '',
      `Для каждой идеи сформируй краткое название (title), суть проблемы (problem, 1-2 предложения), ценность (valueProposition, 1 предложение) и первичную задачу (taskDraft) на русском языке.`,
      `В taskDraft укажи type ("feature" | "bug" | "chore" | "research"), priority ("low" | "medium" | "high" | "critical"), storyPoints (1,2,3,5,8), tags (до 3) и subtasks (2-3 коротких шага).`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго валидный JSON:\n{"ideas":[{"id":"idea_1","title":"...","problem":"...","valueProposition":"...","taskDraft":{"title":"...","description":"...","type":"feature","priority":"high","storyPoints":3,"tags":["ux"],"subtasks":["Шаг 1","Шаг 2"]}}]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as { ideas?: unknown[] };
        res.json({
          ideas: Array.isArray(parsed.ideas) ? parsed.ideas : [],
          providerUsed: `OpenCode (${providerId}/${modelId})`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              ideas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    problem: { type: Type.STRING },
                    valueProposition: { type: Type.STRING },
                    taskDraft: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        description: { type: Type.STRING },
                        type: { type: Type.STRING, enum: ['feature', 'bug', 'chore', 'research'] },
                        priority: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
                        storyPoints: { type: Type.INTEGER },
                        tags: { type: Type.ARRAY, items: { type: Type.STRING } },
                        subtasks: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                      required: ['title', 'description', 'type', 'priority', 'storyPoints', 'tags', 'subtasks'],
                    },
                  },
                  required: ['id', 'title', 'problem', 'valueProposition', 'taskDraft'],
                },
              },
            },
            required: ['ideas'],
          },
        },
      });

      const parsed = JSON.parse((text || '{"ideas":[]}').trim()) as { ideas?: unknown[] };
      res.json({
        ideas: Array.isArray(parsed.ideas) ? parsed.ideas : [],
        providerUsed: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка генерации идей и задач.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Pipeline Mode 2: Generate 3 competing solution variants for comparison (KOD-7)
  app.post('/api/ai/pipeline/solutions', async (req: Request, res: Response) => {
    const {
      topic,
      ideaTitle = '',
      problemStatement = '',
      projectName = 'Проект',
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      topic?: string;
      ideaTitle?: string;
      problemStatement?: string;
      projectName?: string;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    const effectiveTopic = (ideaTitle || topic || '').trim();
    if (!effectiveTopic) {
      res.status(400).json({ error: 'Укажите идею или задачу для проектирования вариантов решения.' });
      return;
    }

    const promptText = [
      `Ты — Principal Software Architect проекта "${projectName}".`,
      `Задача (Режим 2: Создание решений и сравнение вариантов) для: """${effectiveTopic}"""`,
      problemStatement.trim() ? `Детали проблемы/задачи: ${problemStatement.trim()}` : '',
      `Сравни 3 альтернативных подхода реализации на русском языке:`,
      `1) Быстрый MVP (минимум изменений), 2) Сбалансированный продакшн-вариант, 3) Масштабируемая архитектура на вырост.`,
      `Для каждого варианта укажи: id, label (краткий заголовок), approach (суть решения), architectureSteps (3-4 конкретных шага по коду/данным), pros (2-3 плюса), cons (2-3 минуса/компромисса), effortLabel (например "3 SP · 1-2 дня"), riskLevel ("low" | "medium" | "high") и testChecklist (3-4 конкретных сценария проверки/тестирования).`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго валидный JSON:\n{"variants":[{"id":"var_mvp","label":"Вариант А · Быстрый MVP","approach":"...","architectureSteps":["Шаг 1"],"pros":["Плюс 1"],"cons":["Минус 1"],"effortLabel":"3 SP · 1 день","riskLevel":"low","testChecklist":["Тест 1"]}]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as { variants?: unknown[] };
        res.json({
          variants: Array.isArray(parsed.variants) ? parsed.variants : [],
          providerUsed: `OpenCode (${providerId}/${modelId})`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              variants: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    approach: { type: Type.STRING },
                    architectureSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
                    pros: { type: Type.ARRAY, items: { type: Type.STRING } },
                    cons: { type: Type.ARRAY, items: { type: Type.STRING } },
                    effortLabel: { type: Type.STRING },
                    riskLevel: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
                    testChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'id',
                    'label',
                    'approach',
                    'architectureSteps',
                    'pros',
                    'cons',
                    'effortLabel',
                    'riskLevel',
                    'testChecklist',
                  ],
                },
              },
            },
            required: ['variants'],
          },
        },
      });

      const parsed = JSON.parse((text || '{"variants":[]}').trim()) as { variants?: unknown[] };
      res.json({
        variants: Array.isArray(parsed.variants) ? parsed.variants : [],
        providerUsed: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка генерации вариантов решения.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Pipeline Mode 3: Analyze testing results, usefulness rating & user feedback (KOD-8)
  app.post('/api/ai/pipeline/feedback', async (req: Request, res: Response) => {
    const {
      topic = '',
      variantLabel = '',
      variantApproach = '',
      testChecklist = [],
      usefulnessRating = 0,
      verdict = 'pending',
      feedbackNotes = '',
      providerMode = 'builtin_gemini',
      serverUrl = 'http://localhost:4096',
      providerId = 'opencode',
      modelId = 'gemini-4-hydrogen',
    } = req.body as {
      topic?: string;
      variantLabel?: string;
      variantApproach?: string;
      testChecklist?: Array<{ title: string; passed: boolean }>;
      usefulnessRating?: number;
      verdict?: string;
      feedbackNotes?: string;
      providerMode?: string;
      serverUrl?: string;
      providerId?: string;
      modelId?: string;
    };

    const checklistSummary =
      testChecklist.length > 0
        ? testChecklist.map((c) => `- [${c.passed ? 'PASS' : 'FAIL/TODO'}] ${c.title}`).join('\n')
        : '- Проверки не заданы';

    const promptText = [
      `Ты — QA Lead и Product Engineer. Проанализируй результаты тестирования и обратной связи (Режим 3).`,
      `Тема/Задача: ${topic || 'Без названия'}`,
      variantLabel ? `Выбранное решение: ${variantLabel} — ${variantApproach}` : '',
      `Оценка полезности: ${usefulnessRating}/5, Итоговый статус: ${verdict}`,
      `Чек-лист проверок:\n${checklistSummary}`,
      `Комментарии и фидбек пользователя:\n${feedbackNotes || 'Без дополнительных комментариев'}`,
      `Сформируй на русском языке: 1) refinementPlan — чёткое заключение по итогам теста и конкретный план улучшений/доработок (или подтверждение готовности к релизу), 2) followUpTasks — от 0 до 3 конкретных задач на доработку (если есть непройденные проверки или замечания).`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      if (providerMode === 'local_server' || providerMode === 'zen_gateway') {
        const jsonPrompt = `${promptText}\n\nВерни строго валидный JSON:\n{"refinementPlan":"...","followUpTasks":[{"title":"...","description":"...","type":"bug","priority":"high","storyPoints":2,"tags":["qa"],"subtasks":["Шаг 1"]}]}`;
        const ocResult = await callOpenCodeText(providerMode, serverUrl, providerId, modelId, jsonPrompt);
        const parsed = JSON.parse(extractJsonObject(ocResult.text)) as {
          refinementPlan?: string;
          followUpTasks?: unknown[];
        };
        res.json({
          refinementPlan: parsed.refinementPlan || 'Анализ обратной связи завершён.',
          followUpTasks: Array.isArray(parsed.followUpTasks) ? parsed.followUpTasks : [],
          providerUsed: `OpenCode (${providerId}/${modelId})`,
        });
        return;
      }

      const { text, modelLabel } = await generateWithRetry({
        contents: promptText,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              refinementPlan: { type: Type.STRING },
              followUpTasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    type: { type: Type.STRING, enum: ['feature', 'bug', 'chore', 'research'] },
                    priority: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
                    storyPoints: { type: Type.INTEGER },
                    tags: { type: Type.ARRAY, items: { type: Type.STRING } },
                    subtasks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['title', 'description', 'type', 'priority', 'storyPoints', 'tags', 'subtasks'],
                },
              },
            },
            required: ['refinementPlan', 'followUpTasks'],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim()) as {
        refinementPlan?: string;
        followUpTasks?: unknown[];
      };
      res.json({
        refinementPlan: parsed.refinementPlan || 'Анализ обратной связи завершён.',
        followUpTasks: Array.isArray(parsed.followUpTasks) ? parsed.followUpTasks : [],
        providerUsed: modelLabel,
      });
    } catch (err) {
      const formatted = formatAiHttpError(err, 'Ошибка анализа обратной связи.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (options?.withFrontend) {
    if (!isProduction) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = process.env.KODADESK_DIST_DIR
        ? path.resolve(process.env.KODADESK_DIST_DIR)
        : path.resolve(__dirname, 'dist');
      if (fs.existsSync(distPath)) {
        app.use(express.static(distPath));
        app.get('/{*splat}', (_req: Request, res: Response) => {
          res.sendFile(path.join(distPath, 'index.html'));
        });
      }
    }
  }

  return app;
}

export async function startServer() {
  const app = await createApp({ withFrontend: true });
  return app.listen(PORT, HOST, () => {
    console.log(`KodaDesk server running on http://${HOST}:${PORT}`);
  });
}

if (process.env.KODADESK_NO_LISTEN !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
