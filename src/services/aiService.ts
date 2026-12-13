import type {
  GeneratedTaskDraft,
  OpenCodeConfig,
  OpenCodeProviderCatalogItem,
  PipelineFeedbackVerdict,
  PipelineIdeaItem,
  PipelineSolutionVariant,
  PipelineTestCheckItem,
  SprintHealth,
  TaskItem,
} from '../types';

export async function checkOpenCodeConnection(
  mode: OpenCodeConfig['mode'],
  serverUrl: string,
): Promise<{
  ok: boolean;
  reachable: boolean;
  message: string;
  catalog: OpenCodeProviderCatalogItem[];
}> {
  const res = await fetch('/api/opencode/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, serverUrl }),
  });
  const data = await res.json();
  return data;
}

export async function generateTasksFromGoal(params: {
  goal: string;
  projectName: string;
  projectKey: string;
  sprintName: string;
  existingTitles: string[];
  config: OpenCodeConfig;
}): Promise<{ tasks: GeneratedTaskDraft[]; providerUsed: string }> {
  const res = await fetch('/api/ai/decompose-tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal: params.goal,
      projectName: params.projectName,
      projectKey: params.projectKey,
      sprintName: params.sprintName,
      existingTitles: params.existingTitles,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Не удалось сгенерировать задачи.');
  }
  const tasks: GeneratedTaskDraft[] = (data.tasks || []).map(
    (t: Omit<GeneratedTaskDraft, 'selected'>) => ({
      title: String(t.title || 'Новая задача'),
      description: String(t.description || ''),
      type: t.type || 'feature',
      priority: t.priority || 'medium',
      storyPoints: Number(t.storyPoints) || 3,
      tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
      subtasks: Array.isArray(t.subtasks) ? t.subtasks.map(String) : [],
      selected: true,
    }),
  );
  return {
    tasks,
    providerUsed: String(data.providerUsed || 'AI'),
  };
}

export async function analyzeProjectProgress(params: {
  projectName: string;
  sprintName: string;
  tasks: TaskItem[];
  config: OpenCodeConfig;
}): Promise<{
  health: SprintHealth;
  completionRate: number;
  summary: string;
  bottlenecks: string[];
  recommendations: string[];
  providerUsed: string;
}> {
  const res = await fetch('/api/ai/analyze-progress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectName: params.projectName,
      sprintName: params.sprintName,
      tasks: params.tasks.map((t) => ({
        issueKey: t.issueKey,
        title: t.title,
        status: t.status,
        priority: t.priority,
        storyPoints: t.storyPoints,
        progressPercent: t.progressPercent,
        opencodeStatus: t.opencodeStatus,
      })),
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Не удалось выполнить AI-анализ прогресса.');
  }
  return data;
}

export async function generateSubtasksForTask(params: {
  title: string;
  description: string;
  type: string;
  config: OpenCodeConfig;
}): Promise<string[]> {
  const res = await fetch('/api/ai/task-subtasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: params.title,
      description: params.description,
      type: params.type,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Не удалось сгенерировать подзадачи.');
  }
  return Array.isArray(data.subtasks) ? data.subtasks : [];
}

export class OpenCodeCancelledClientError extends Error {
  constructor(message = 'Выполнение OpenCode отменено пользователем.') {
    super(message);
    this.name = 'OpenCodeCancelledClientError';
  }
}

export function createOpenCodeIdempotencyKey(taskId: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `oc_${taskId}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 96);
}

export async function cancelOpenCodeDispatch(idempotencyKey: string): Promise<void> {
  if (!idempotencyKey.trim()) return;
  await fetch('/api/opencode/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idempotencyKey }),
  }).catch(() => undefined);
}

export async function dispatchTaskToOpenCode(params: {
  task: TaskItem;
  config: OpenCodeConfig;
  idempotencyKey?: string;
  signal?: AbortSignal;
}): Promise<{
  externalSessionId: string;
  output: string;
  status: 'completed' | 'failed' | 'cancelled';
  providerLabel: string;
  deduplicated?: boolean;
}> {
  const configuredTimeout = Math.min(120000, Math.max(5000, Number(params.config.timeoutMs) || 25000));
  const clientTimeoutMs = configuredTimeout + 6000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), clientTimeoutMs);

  const onExternalAbort = () => controller.abort(new OpenCodeCancelledClientError());
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      throw new OpenCodeCancelledClientError();
    }
    params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch('/api/opencode/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        issueKey: params.task.issueKey,
        title: params.task.title,
        description: params.task.description,
        subtasks: params.task.subtasks,
        workspacePath: params.config.workspacePath,
        gitBranch: params.config.gitBranch || '',
        timeoutMs: configuredTimeout,
        idempotencyKey: params.idempotencyKey || '',
        providerMode: params.config.mode,
        serverUrl: params.config.serverUrl,
        providerId: params.config.providerId,
        modelId: params.config.modelId,
      }),
      signal: controller.signal,
    });

    const raw = await res.text();
    const data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (res.status === 499 || data.cancelled === true) {
      throw new OpenCodeCancelledClientError(String(data.error || 'Выполнение OpenCode отменено.'));
    }
    if (!res.ok) {
      throw new Error(String(data.error || 'Ошибка отправки задачи в OpenCode.'));
    }
    return data as {
      externalSessionId: string;
      output: string;
      status: 'completed' | 'failed' | 'cancelled';
      providerLabel: string;
      deduplicated?: boolean;
    };
  } catch (err) {
    if (err instanceof OpenCodeCancelledClientError || params.signal?.aborted) {
      throw new OpenCodeCancelledClientError();
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Превышен клиентский таймаут ожидания OpenCode (${Math.round(configuredTimeout / 1000)} сек).`);
    }
    if (err instanceof Error && err.message === 'timeout') {
      throw new Error(`Превышен клиентский таймаут ожидания OpenCode (${Math.round(configuredTimeout / 1000)} сек).`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchOpenCodeRemoteSessions(
  mode: OpenCodeConfig['mode'],
  serverUrl: string,
): Promise<{
  ok: boolean;
  sessions: Array<{ id: string; title: string; updatedAt: number }>;
  message: string;
}> {
  const res = await fetch('/api/opencode/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, serverUrl }),
  });
  return res.json();
}

export async function sendOpenCodeFollowUp(params: {
  task: TaskItem;
  instruction: string;
  config: OpenCodeConfig;
  signal?: AbortSignal;
}): Promise<{
  externalSessionId: string;
  output: string;
  status: 'completed' | 'failed' | 'cancelled';
  providerLabel: string;
}> {
  const configuredTimeout = Math.min(120000, Math.max(5000, Number(params.config.timeoutMs) || 25000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), configuredTimeout + 6000);
  const onExternalAbort = () => controller.abort(new OpenCodeCancelledClientError());
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timer);
      throw new OpenCodeCancelledClientError();
    }
    params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch('/api/opencode/followup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        externalSessionId: params.task.opencodeSessionId,
        issueKey: params.task.issueKey,
        title: params.task.title,
        previousOutput: params.task.opencodeSummary,
        instruction: params.instruction,
        gitBranch: params.config.gitBranch || '',
        timeoutMs: configuredTimeout,
        providerMode: params.config.mode,
        serverUrl: params.config.serverUrl,
        providerId: params.config.providerId,
        modelId: params.config.modelId,
      }),
      signal: controller.signal,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (res.status === 499 || data.cancelled === true) {
      throw new OpenCodeCancelledClientError(String(data.error || 'Запрос отменён пользователем.'));
    }
    if (!res.ok) {
      throw new Error(String(data.error || 'Ошибка отправки уточнения в OpenCode.'));
    }
    return data as {
      externalSessionId: string;
      output: string;
      status: 'completed' | 'failed' | 'cancelled';
      providerLabel: string;
    };
  } catch (err) {
    if (err instanceof OpenCodeCancelledClientError || params.signal?.aborted) {
      throw new OpenCodeCancelledClientError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export interface TaskExecutionPlanItem {
  taskId: string;
  issueKey: string;
  rationale: string;
  nextAction: string;
}

export async function studyOpenTasks(params: {
  projectName: string;
  tasks: TaskItem[];
  config: OpenCodeConfig;
}): Promise<{
  overview: string;
  orderedPlan: TaskExecutionPlanItem[];
  providerUsed: string;
}> {
  const res = await fetch('/api/ai/study-tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectName: params.projectName,
      tasks: params.tasks.map((t) => ({
        id: t.id,
        issueKey: t.issueKey,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        storyPoints: t.storyPoints,
      })),
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Не удалось изучить задачи проекта.');
  }
  return data;
}

async function postPipelineJson<T>(
  url: string,
  body: Record<string, unknown>,
  fallbackError: string,
  externalSignal?: AbortSignal,
  timeoutMs = 45000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);

  const onExternalAbort = () => controller.abort(new Error('cancelled'));
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new Error('Запрос отменён пользователем.');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      if (!res.ok) {
        throw new Error(`${fallbackError} (HTTP ${res.status})`);
      }
      throw new Error('Сервер вернул некорректный ответ.');
    }
    if (!res.ok) {
      throw new Error(String(data.error || fallbackError));
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        externalSignal?.aborted
          ? 'Генерация отменена.'
          : 'Превышено время ожидания ответа от AI (45 сек). Повторите попытку.',
      );
    }
    if (err instanceof Error && err.message === 'cancelled') {
      throw new Error('Генерация отменена.');
    }
    if (err instanceof Error && err.message === 'timeout') {
      throw new Error('Превышено время ожидания ответа от AI (45 сек). Повторите попытку.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function generatePipelineIdeas(params: {
  topic: string;
  constraints: string;
  projectName: string;
  existingTitles: string[];
  config: OpenCodeConfig;
  signal?: AbortSignal;
}): Promise<{ ideas: PipelineIdeaItem[]; providerUsed: string }> {
  const data = await postPipelineJson<{ ideas?: Partial<PipelineIdeaItem>[]; providerUsed?: string }>(
    '/api/ai/pipeline/ideas',
    {
      topic: params.topic,
      constraints: params.constraints,
      projectName: params.projectName,
      existingTitles: params.existingTitles,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    },
    'Не удалось сгенерировать идеи.',
    params.signal,
  );
  const ideas: PipelineIdeaItem[] = (data.ideas || []).map(
    (item: Partial<PipelineIdeaItem>, idx: number) => ({
      id: String(item.id || `idea_${Date.now()}_${idx}`),
      title: String(item.title || 'Идея'),
      problem: String(item.problem || ''),
      valueProposition: String(item.valueProposition || ''),
      taskDraft: {
        title: String(item.taskDraft?.title || item.title || 'Новая задача'),
        description: String(item.taskDraft?.description || item.problem || ''),
        type: item.taskDraft?.type || 'feature',
        priority: item.taskDraft?.priority || 'medium',
        storyPoints: Number(item.taskDraft?.storyPoints) || 3,
        tags: Array.isArray(item.taskDraft?.tags) ? item.taskDraft.tags.map(String) : [],
        subtasks: Array.isArray(item.taskDraft?.subtasks)
          ? item.taskDraft.subtasks.map(String)
          : [],
        selected: true,
      },
    }),
  );
  return {
    ideas,
    providerUsed: String(data.providerUsed || 'AI'),
  };
}

export async function generatePipelineSolutions(params: {
  topic: string;
  ideaTitle: string;
  problemStatement: string;
  projectName: string;
  config: OpenCodeConfig;
  signal?: AbortSignal;
}): Promise<{ variants: PipelineSolutionVariant[]; providerUsed: string }> {
  const data = await postPipelineJson<{
    variants?: Partial<PipelineSolutionVariant>[];
    providerUsed?: string;
  }>(
    '/api/ai/pipeline/solutions',
    {
      topic: params.topic,
      ideaTitle: params.ideaTitle,
      problemStatement: params.problemStatement,
      projectName: params.projectName,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    },
    'Не удалось создать варианты решения.',
    params.signal,
  );
  const variants: PipelineSolutionVariant[] = (data.variants || []).map(
    (v: Partial<PipelineSolutionVariant>, idx: number) => ({
      id: String(v.id || `var_${Date.now()}_${idx}`),
      label: String(v.label || `Вариант ${idx + 1}`),
      approach: String(v.approach || ''),
      architectureSteps: Array.isArray(v.architectureSteps) ? v.architectureSteps.map(String) : [],
      pros: Array.isArray(v.pros) ? v.pros.map(String) : [],
      cons: Array.isArray(v.cons) ? v.cons.map(String) : [],
      effortLabel: String(v.effortLabel || '3 SP'),
      riskLevel: v.riskLevel === 'high' || v.riskLevel === 'medium' ? v.riskLevel : 'low',
      testChecklist: Array.isArray(v.testChecklist) ? v.testChecklist.map(String) : [],
    }),
  );
  return {
    variants,
    providerUsed: String(data.providerUsed || 'AI'),
  };
}

export async function analyzePipelineFeedback(params: {
  topic: string;
  variantLabel: string;
  variantApproach: string;
  testChecklist: PipelineTestCheckItem[];
  usefulnessRating: number;
  verdict: PipelineFeedbackVerdict;
  feedbackNotes: string;
  config: OpenCodeConfig;
  signal?: AbortSignal;
}): Promise<{
  refinementPlan: string;
  followUpTasks: GeneratedTaskDraft[];
  providerUsed: string;
}> {
  const data = await postPipelineJson<{
    refinementPlan?: string;
    followUpTasks?: Omit<GeneratedTaskDraft, 'selected'>[];
    providerUsed?: string;
  }>(
    '/api/ai/pipeline/feedback',
    {
      topic: params.topic,
      variantLabel: params.variantLabel,
      variantApproach: params.variantApproach,
      testChecklist: params.testChecklist.map((c) => ({ title: c.title, passed: c.passed })),
      usefulnessRating: params.usefulnessRating,
      verdict: params.verdict,
      feedbackNotes: params.feedbackNotes,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    },
    'Не удалось проанализировать обратную связь.',
    params.signal,
  );
  const followUpTasks: GeneratedTaskDraft[] = (data.followUpTasks || []).map(
    (t: Omit<GeneratedTaskDraft, 'selected'>) => ({
      title: String(t.title || 'Задача доработки'),
      description: String(t.description || ''),
      type: t.type || 'bug',
      priority: t.priority || 'high',
      storyPoints: Number(t.storyPoints) || 2,
      tags: Array.isArray(t.tags) ? t.tags.map(String) : ['qa'],
      subtasks: Array.isArray(t.subtasks) ? t.subtasks.map(String) : [],
      selected: true,
    }),
  );
  return {
    refinementPlan: String(data.refinementPlan || ''),
    followUpTasks,
    providerUsed: String(data.providerUsed || 'AI'),
  };
}
