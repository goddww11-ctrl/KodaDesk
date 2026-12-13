export function isTransientAiError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('таймаут') ||
    lower.includes('timeout') ||
    lower.includes('"code":500')
  );
}

export function createOpenCodeCancelledError(
  message = 'Выполнение OpenCode отменено пользователем.',
): Error {
  const err = new Error(message);
  err.name = 'OpenCodeCancelledError';
  return err;
}

export function isCancelledError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error) {
    if (err.name === 'OpenCodeCancelledError' || err.name === 'AbortError') {
      return true;
    }
    const lower = err.message.toLowerCase();
    return (
      lower.includes('отменен') ||
      lower.includes('cancelled') ||
      lower.includes('aborted')
    );
  }
  return false;
}

export function formatAiHttpError(
  err: unknown,
  fallbackMessage: string,
): { status: number; message: string; cancelled?: boolean } {
  if (isCancelledError(err)) {
    return {
      status: 499,
      message: 'Выполнение запроса отменено пользователем.',
      cancelled: true,
    };
  }

  const raw = err instanceof Error ? err.message : String(err);
  let code = 500;
  let apiStatus = '';
  let apiMessage = raw;

  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; status?: string; message?: string };
    };
    if (parsed?.error) {
      code = Number(parsed.error.code) || 500;
      apiStatus = String(parsed.error.status || '');
      apiMessage = String(parsed.error.message || raw);
    }
  } catch {
    // plain text error
  }

  if (raw.toLowerCase().includes('таймаут') || raw.toLowerCase().includes('timeout')) {
    return {
      status: 504,
      message:
        'AI-модель отвечает слишком долго (превышен таймаут). Повторите попытку или увеличьте таймаут OpenCode.',
    };
  }
  if (code === 503 || apiStatus === 'UNAVAILABLE' || raw.includes('503') || raw.includes('UNAVAILABLE')) {
    return {
      status: 503,
      message:
        'AI-модель временно перегружена (503 UNAVAILABLE). Повторите попытку через пару секунд или выберите OpenCode провайдер.',
    };
  }
  if (code === 429 || apiStatus === 'RESOURCE_EXHAUSTED' || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Достигнут лимит запросов к AI (429 RESOURCE_EXHAUSTED). Подождите немного или используйте OpenCode провайдер.',
    };
  }
  if (
    code === 403 ||
    apiStatus === 'PERMISSION_DENIED' ||
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED')
  ) {
    return {
      status: 403,
      message: 'Доступ к Gemini API отклонён. Проверьте GEMINI_API_KEY в настройках сервера.',
    };
  }

  return {
    status: code >= 400 && code < 600 ? code : 500,
    message: apiMessage || fallbackMessage,
  };
}

export function validateSafeOpenCodeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Некорректный формат URL сервера OpenCode.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Разрешены только протоколы HTTP и HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.startsWith('169.254.')
  ) {
    throw new Error('Указанный хост заблокирован политикой безопасности.');
  }
  return parsed;
}

export function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function clampOpenCodeTimeout(rawMs: unknown, defaultMs = 25000): number {
  const numeric = Number(rawMs);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return defaultMs;
  }
  return Math.min(120000, Math.max(5000, Math.round(numeric)));
}

interface InFlightEntry<T> {
  promise: Promise<T>;
  controller: AbortController;
  refCount: number;
  cancelled: boolean;
}

interface CompletedEntry<T> {
  value: T;
  expiresAt: number;
}

export interface IdempotentDispatchRegistry {
  run: <T>(
    idempotencyKey: string | undefined,
    taskFn: (signal: AbortSignal) => Promise<T>,
    externalSignal?: AbortSignal,
  ) => Promise<{ value: T; deduplicated: boolean }>;
  cancel: (idempotencyKey: string) => boolean;
  hasInFlight: (idempotencyKey: string) => boolean;
  clear: () => void;
}

export function createIdempotentDispatchRegistry(ttlMs = 120_000): IdempotentDispatchRegistry {
  const inFlight = new Map<string, InFlightEntry<unknown>>();
  const completed = new Map<string, CompletedEntry<unknown>>();

  const pruneExpired = () => {
    const now = Date.now();
    for (const [k, entry] of completed.entries()) {
      if (entry.expiresAt <= now) {
        completed.delete(k);
      }
    }
  };

  const run = async <T>(
    idempotencyKey: string | undefined,
    taskFn: (signal: AbortSignal) => Promise<T>,
    externalSignal?: AbortSignal,
  ): Promise<{ value: T; deduplicated: boolean }> => {
    if (externalSignal?.aborted) {
      throw createOpenCodeCancelledError();
    }

    const cleanKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim().slice(0, 128) : '';
    pruneExpired();

    if (cleanKey) {
      const cached = completed.get(cleanKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { value: cached.value as T, deduplicated: true };
      }

      const existing = inFlight.get(cleanKey) as InFlightEntry<T> | undefined;
      if (existing) {
        existing.refCount += 1;
        const detach = () => {
          existing.refCount -= 1;
          if (existing.refCount <= 0 && !existing.cancelled) {
            existing.cancelled = true;
            existing.controller.abort(createOpenCodeCancelledError());
            inFlight.delete(cleanKey);
          }
        };
        const onExternalAbort = () => detach();
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
        try {
          const value = await existing.promise;
          return { value, deduplicated: true };
        } finally {
          externalSignal?.removeEventListener('abort', onExternalAbort);
        }
      }
    }

    const controller = new AbortController();
    const entry: InFlightEntry<T> = {
      promise: Promise.resolve(undefined as T),
      controller,
      refCount: 1,
      cancelled: false,
    };

    const onExternalAbort = () => {
      entry.refCount -= 1;
      if (entry.refCount <= 0 && !entry.cancelled) {
        entry.cancelled = true;
        controller.abort(createOpenCodeCancelledError());
        if (cleanKey) {
          inFlight.delete(cleanKey);
        }
      }
    };
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const execPromise = (async (): Promise<T> => {
      try {
        const result = await taskFn(controller.signal);
        if (controller.signal.aborted || entry.cancelled) {
          throw createOpenCodeCancelledError();
        }
        if (cleanKey) {
          completed.set(cleanKey, {
            value: result,
            expiresAt: Date.now() + ttlMs,
          });
        }
        return result;
      } finally {
        if (cleanKey && inFlight.get(cleanKey) === entry) {
          inFlight.delete(cleanKey);
        }
      }
    })();

    entry.promise = execPromise;
    if (cleanKey) {
      inFlight.set(cleanKey, entry as InFlightEntry<unknown>);
    }

    try {
      const value = await execPromise;
      return { value, deduplicated: false };
    } finally {
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };

  const cancel = (idempotencyKey: string): boolean => {
    const cleanKey = idempotencyKey.trim().slice(0, 128);
    const entry = inFlight.get(cleanKey);
    if (!entry) return false;
    entry.cancelled = true;
    entry.controller.abort(createOpenCodeCancelledError());
    inFlight.delete(cleanKey);
    return true;
  };

  const hasInFlight = (idempotencyKey: string): boolean => {
    return inFlight.has(idempotencyKey.trim().slice(0, 128));
  };

  const clear = () => {
    for (const entry of inFlight.values()) {
      entry.cancelled = true;
      entry.controller.abort(createOpenCodeCancelledError());
    }
    inFlight.clear();
    completed.clear();
  };

  return { run, cancel, hasInFlight, clear };
}
