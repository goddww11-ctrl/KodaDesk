import type {
  GeneratedTaskDraft,
  OpenCodeConfig,
  OpenCodeProviderCatalogItem,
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

export async function dispatchTaskToOpenCode(params: {
  task: TaskItem;
  config: OpenCodeConfig;
}): Promise<{
  externalSessionId: string;
  output: string;
  status: 'completed' | 'failed';
  providerLabel: string;
}> {
  const res = await fetch('/api/opencode/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      issueKey: params.task.issueKey,
      title: params.task.title,
      description: params.task.description,
      subtasks: params.task.subtasks,
      workspacePath: params.config.workspacePath,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Ошибка отправки задачи в OpenCode.');
  }
  return data;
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
}): Promise<{
  externalSessionId: string;
  output: string;
  status: 'completed' | 'failed';
  providerLabel: string;
}> {
  const res = await fetch('/api/opencode/followup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      externalSessionId: params.task.opencodeSessionId,
      issueKey: params.task.issueKey,
      title: params.task.title,
      previousOutput: params.task.opencodeSummary,
      instruction: params.instruction,
      providerMode: params.config.mode,
      serverUrl: params.config.serverUrl,
      providerId: params.config.providerId,
      modelId: params.config.modelId,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Ошибка отправки уточнения в OpenCode.');
  }
  return data;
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

