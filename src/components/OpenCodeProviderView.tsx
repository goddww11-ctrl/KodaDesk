import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Loader2,
  RefreshCw,
  Server,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  OpenCodeConfig,
  OpenCodeMode,
  OpenCodeProviderCatalogItem,
  OpenCodeSessionRecord,
} from '../types';
import { checkOpenCodeConnection, fetchOpenCodeRemoteSessions } from '../services/aiService';

interface OpenCodeProviderViewProps {
  config: OpenCodeConfig;
  sessions: OpenCodeSessionRecord[];
  onSaveConfig: (
    next: Omit<OpenCodeConfig, 'ownerId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
}

const DEFAULT_CATALOG: OpenCodeProviderCatalogItem[] = [
  {
    providerId: 'google',
    providerName: 'Встроенный AI (Gemini)',
    models: [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen (Fast & Structured)', context: '1M' }],
  },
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
    providerName: 'Anthropic (через OpenCode)',
    models: [
      { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4', context: '200K' },
      { id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet', context: '200K' },
    ],
  },
  {
    providerId: 'openai',
    providerName: 'OpenAI (через OpenCode)',
    models: [
      { id: 'gpt-4.1', name: 'GPT-4.1', context: '1M' },
      { id: 'o4-mini', name: 'o4-mini', context: '200K' },
    ],
  },
];

export const OpenCodeProviderView: React.FC<OpenCodeProviderViewProps> = ({
  config,
  sessions,
  onSaveConfig,
}) => {
  const [mode, setMode] = useState<OpenCodeMode>(config.mode);
  const [serverUrl, setServerUrl] = useState(config.serverUrl || 'http://localhost:4096');
  const [providerId, setProviderId] = useState(config.providerId || 'google');
  const [modelId, setModelId] = useState(config.modelId || 'gemini-4-hydrogen');
  const [workspacePath, setWorkspacePath] = useState(config.workspacePath || '');
  const [gitBranch, setGitBranch] = useState(config.gitBranch || '');
  const [timeoutSec, setTimeoutSec] = useState<number>(
    Math.round((Number(config.timeoutMs) || 25000) / 1000),
  );
  const [autoSyncProgress, setAutoSyncProgress] = useState(config.autoSyncProgress);
  const [catalog, setCatalog] = useState<OpenCodeProviderCatalogItem[]>(DEFAULT_CATALOG);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [loadingRemoteSessions, setLoadingRemoteSessions] = useState(false);
  const [remoteSessions, setRemoteSessions] = useState<
    Array<{ id: string; title: string; updatedAt: number }>
  >([]);

  const activeProviderModels =
    catalog.find((p) => p.providerId === providerId)?.models || catalog[0]?.models || [];

  const handleModeChange = (nextMode: OpenCodeMode) => {
    setMode(nextMode);
    setProbeResult(null);
    if (nextMode === 'builtin_gemini') {
      setProviderId('google');
      setModelId('gemini-4-hydrogen');
    } else if (nextMode === 'local_server') {
      setServerUrl((prev) => (prev.includes('opencode.ai') || !prev ? 'http://localhost:4096' : prev));
      if (providerId === 'google') {
        setProviderId('opencode');
        setModelId('grok-code');
      }
    } else if (nextMode === 'zen_gateway') {
      setServerUrl('https://opencode.ai/zen/v1');
      setProviderId('opencode');
      setModelId('grok-code');
    }
  };

  const handleProbe = async () => {
    setChecking(true);
    setProbeResult(null);
    try {
      const res = await checkOpenCodeConnection(mode, serverUrl);
      setProbeResult({ ok: res.ok && res.reachable, message: res.message });
      if (Array.isArray(res.catalog) && res.catalog.length > 0) {
        setCatalog(res.catalog);
      }
    } catch (err) {
      setProbeResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Ошибка проверки OpenCode.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleLoadRemoteSessions = async () => {
    setLoadingRemoteSessions(true);
    try {
      const res = await fetchOpenCodeRemoteSessions(mode, serverUrl);
      setRemoteSessions(res.sessions || []);
      setProbeResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setProbeResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Ошибка загрузки сессий OpenCode.',
      });
    } finally {
      setLoadingRemoteSessions(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveConfig({
        mode,
        serverUrl,
        providerId,
        modelId,
        workspacePath,
        gitBranch,
        timeoutMs: Math.min(120, Math.max(5, Number(timeoutSec) || 25)) * 1000,
        autoSyncProgress,
      });
      setProbeResult({
        ok: true,
        message: 'Конфигурация провайдера сохранена в профиль.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Provider Settings Card */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Интеграция провайдера OpenCode
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Подключите локальный сервер `opencode serve`, шлюз OpenCode Zen или используйте встроенный AI-движок для создания и выполнения задач.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleProbe()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {checking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Проверить и загрузить модели
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {saving ? 'Сохранение...' : 'Сохранить настройки'}
            </button>
          </div>
        </div>

        {/* Mode Selector */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(
            [
              {
                id: 'builtin_gemini',
                title: 'Встроенный AI-движок',
                desc: 'Работает сразу из коробки без локального демона. Идеально для генерации задач и анализа прогресса.',
              },
              {
                id: 'local_server',
                title: 'Локальный OpenCode Server',
                desc: 'Подключение к `opencode serve --port 4096` с доступом к вашим локальным провайдерам и сессиям.',
              },
              {
                id: 'zen_gateway',
                title: 'OpenCode Zen Gateway',
                desc: 'Единый OpenAI-совместимый шлюз `opencode.ai/zen/v1` с курируемыми кодовыми моделями.',
              },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleModeChange(item.id)}
              className={`text-left rounded-xl border p-4 transition-colors ${
                mode === item.id
                  ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {item.title}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {item.desc}
              </p>
            </button>
          ))}
        </div>

        {/* Connection Form */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              URL сервера / шлюза OpenCode
            </label>
            <input
              type="text"
              disabled={mode === 'builtin_gemini'}
              value={mode === 'builtin_gemini' ? 'Встроенный серверный прокси /api/ai/*' : serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://localhost:4096"
              className="w-full text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5 disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Путь к репозиторию (контекст для OpenCode)
            </label>
            <input
              type="text"
              value={workspacePath}
              onChange={(e) => setWorkspacePath(e.target.value)}
              placeholder="/Users/dev/projects/kodadesk"
              className="w-full text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Провайдер OpenCode
            </label>
            <select
              value={providerId}
              onChange={(e) => {
                const nextProv = e.target.value;
                setProviderId(nextProv);
                const firstModel = catalog.find((c) => c.providerId === nextProv)?.models[0];
                if (firstModel) setModelId(firstModel.id);
              }}
              className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5"
            >
              {catalog.map((p) => (
                <option key={p.providerId} value={p.providerId}>
                  {p.providerName} ({p.providerId})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Модель
            </label>
            <select
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              className="w-full text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5"
            >
              {activeProviderModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Ветка Git (контекст для OpenCode)
            </label>
            <input
              type="text"
              value={gitBranch}
              onChange={(e) => setGitBranch(e.target.value)}
              placeholder="main"
              className="w-full text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Таймаут выполнения OpenCode
            </label>
            <select
              value={timeoutSec}
              onChange={(e) => setTimeoutSec(Number(e.target.value) || 25)}
              className="w-full text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5"
            >
              <option value={15}>15 сек (быстрый отклик)</option>
              <option value={25}>25 сек (по умолчанию)</option>
              <option value={45}>45 сек (средние задачи)</option>
              <option value={60}>60 сек (сложный анализ)</option>
              <option value={90}>90 сек (длинные сессии)</option>
              <option value={120}>120 сек (максимум)</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={autoSyncProgress}
            onChange={(e) => setAutoSyncProgress(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          Автоматически переводить задачу в «В работе» и обновлять процент выполнения после успешного запуска в OpenCode
        </label>

        {probeResult && (
          <div
            className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs ${
              probeResult.ok
                ? 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
            }`}
          >
            {probeResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{probeResult.message}</span>
          </div>
        )}

        {/* CLI Quickstart */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-blue-500" />
            Команда запуска локального OpenCode-провайдера на десктопе
          </div>
          <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto">
            opencode serve --port 4096 --hostname 127.0.0.1
          </pre>
        </div>
      </div>

      {/* Sessions History */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-blue-500" />
            Журнал сессий OpenCode ({sessions.length})
          </h3>
          {mode === 'local_server' && (
            <button
              type="button"
              disabled={loadingRemoteSessions}
              onClick={() => void handleLoadRemoteSessions()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRemoteSessions ? 'animate-spin' : ''}`} />
              Синхронизировать с `opencode serve`
            </button>
          )}
        </div>

        {remoteSessions.length > 0 && (
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-2">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Активные сессии на локальном сервере OpenCode ({remoteSessions.length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {remoteSessions.map((rs) => (
                <div
                  key={rs.id}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs flex items-center justify-between gap-2"
                >
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {rs.title}
                  </span>
                  <span className="font-mono text-slate-400 shrink-0">{rs.id}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {sessions.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            Сессий пока нет. Откройте любую задачу на доске или в бэклоге и нажмите «Запустить в OpenCode».
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {sessions.map((sess) => {
              const isExpanded = expandedSessionId === sess.id;
              return (
                <div key={sess.id} className="p-4 space-y-2">
                  <div
                    onClick={() => setExpandedSessionId(isExpanded ? null : sess.id)}
                    className="flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {sess.taskKey}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
                        {sess.providerId}/{sess.modelId}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        ID: {sess.externalSessionId}
                      </span>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        sess.status === 'completed'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : sess.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : sess.status === 'cancelled'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-blue-600 dark:text-blue-400'
                      }`}
                    >
                      {sess.status === 'completed'
                        ? 'Выполнено'
                        : sess.status === 'failed'
                          ? 'Ошибка'
                          : sess.status === 'cancelled'
                            ? 'Отменено'
                            : sess.status}
                    </span>
                  </div>

                  {isExpanded && (
                    <pre className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono whitespace-pre-wrap text-slate-700 dark:text-slate-300 max-h-72 overflow-y-auto">
                      {sess.output}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
