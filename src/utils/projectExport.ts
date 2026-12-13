import type {
  OpenCodeSessionRecord,
  PipelineRunRecord,
  ProgressReport,
  Project,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TaskType,
} from '../types';

export interface ProjectBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  project: {
    key: string;
    name: string;
    description: string;
    activeSprintName: string;
    taskCounter: number;
  };
  tasks: Array<{
    issueKey: string;
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    type: TaskType;
    storyPoints: number;
    sprintName: string;
    assigneeName: string;
    progressPercent: number;
    subtasks: Array<{ id: string; title: string; done: boolean }>;
    tags: string[];
    aiGenerated: boolean;
    opencodeSessionId: string;
    opencodeStatus: TaskItem['opencodeStatus'];
    opencodeSummary: string;
  }>;
  reports: Array<Omit<ProgressReport, 'createdAt' | 'updatedAt'>>;
  sessions: Array<Omit<OpenCodeSessionRecord, 'createdAt' | 'updatedAt'>>;
  pipelineRuns: Array<Omit<PipelineRunRecord, 'createdAt' | 'updatedAt'>>;
}

export interface ImportedTaskInput {
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  storyPoints: number;
  tags: string[];
  subtasks: string[];
  status: TaskStatus;
  assigneeName?: string;
}

const VALID_STATUSES: readonly TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done'];
const VALID_PRIORITIES: readonly TaskPriority[] = ['low', 'medium', 'high', 'critical'];
const VALID_TYPES: readonly TaskType[] = ['feature', 'bug', 'chore', 'research'];

export function calculateCompletionRate(
  tasks: Array<Pick<TaskItem, 'status' | 'storyPoints'>>,
): number {
  if (!Array.isArray(tasks) || tasks.length === 0) return 0;
  const totalPoints = tasks.reduce((acc, t) => acc + (Number(t.storyPoints) || 0), 0);
  if (totalPoints > 0) {
    const donePoints = tasks
      .filter((t) => t.status === 'done')
      .reduce((acc, t) => acc + (Number(t.storyPoints) || 0), 0);
    return Math.round((donePoints / totalPoints) * 100);
  }
  const doneCount = tasks.filter((t) => t.status === 'done').length;
  return Math.round((doneCount / tasks.length) * 100);
}

export function escapeCsvCell(value: unknown): string {
  let str = value == null ? '' : String(value);
  if (/^[=+@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTasksToCsv(tasks: TaskItem[]): string {
  const headers = [
    'Ключ',
    'Название',
    'Статус',
    'Приоритет',
    'Тип',
    'Story Points',
    'Прогресс (%)',
    'Спринт',
    'Исполнитель',
    'Подзадачи',
    'Теги',
    'Статус OpenCode',
    'ID сессии OpenCode',
    'Описание',
  ];

  const rows = tasks.map((task) => {
    const doneCount = (task.subtasks || []).filter((s) => s.done).length;
    const totalCount = (task.subtasks || []).length;
    const subtasksLabel = totalCount > 0 ? `${doneCount}/${totalCount}` : '0/0';
    return [
      task.issueKey,
      task.title,
      task.status,
      task.priority,
      task.type,
      task.storyPoints,
      task.progressPercent,
      task.sprintName,
      task.assigneeName,
      subtasksLabel,
      (task.tags || []).join('; '),
      task.opencodeStatus,
      task.opencodeSessionId || '',
      task.description || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function exportProjectBackupJson(input: {
  project: Project;
  tasks: TaskItem[];
  reports: ProgressReport[];
  sessions: OpenCodeSessionRecord[];
  pipelineRuns: PipelineRunRecord[];
}): string {
  const payload: ProjectBackupPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project: {
      key: input.project.key,
      name: input.project.name,
      description: input.project.description,
      activeSprintName: input.project.activeSprintName,
      taskCounter: input.project.taskCounter,
    },
    tasks: input.tasks.map((t) => ({
      issueKey: t.issueKey,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      type: t.type,
      storyPoints: t.storyPoints,
      sprintName: t.sprintName,
      assigneeName: t.assigneeName,
      progressPercent: t.progressPercent,
      subtasks: t.subtasks || [],
      tags: t.tags || [],
      aiGenerated: Boolean(t.aiGenerated),
      opencodeSessionId: t.opencodeSessionId || '',
      opencodeStatus: t.opencodeStatus || 'none',
      opencodeSummary: t.opencodeSummary || '',
    })),
    reports: input.reports.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    sessions: input.sessions.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    pipelineRuns: input.pipelineRuns.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectBackupTasks(rawJson: string): {
  sourceProjectName?: string;
  tasks: ImportedTaskInput[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Файл не содержит корректный JSON.');
  }

  let rawTasks: unknown[] = [];
  let sourceProjectName: string | undefined;

  if (Array.isArray(parsed)) {
    rawTasks = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as { project?: { name?: unknown }; tasks?: unknown };
    if (obj.project && typeof obj.project.name === 'string') {
      sourceProjectName = obj.project.name;
    }
    if (Array.isArray(obj.tasks)) {
      rawTasks = obj.tasks;
    } else {
      throw new Error('В JSON-бэкапе отсутствует массив tasks.');
    }
  } else {
    throw new Error('Ожидается JSON-объект бэкапа или массив задач.');
  }

  const tasks: ImportedTaskInput[] = rawTasks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 50)
    .map((item) => {
      const title = String(item.title || '').trim().slice(0, 180);
      const status = VALID_STATUSES.includes(item.status as TaskStatus)
        ? (item.status as TaskStatus)
        : 'todo';
      const priority = VALID_PRIORITIES.includes(item.priority as TaskPriority)
        ? (item.priority as TaskPriority)
        : 'medium';
      const type = VALID_TYPES.includes(item.type as TaskType)
        ? (item.type as TaskType)
        : 'feature';
      const rawSp = Number(item.storyPoints);
      const storyPoints = Number.isFinite(rawSp)
        ? Math.min(100, Math.max(0, Math.round(rawSp)))
        : 3;

      const tags = Array.isArray(item.tags)
        ? item.tags.map((t) => String(t || '').trim().slice(0, 40)).filter(Boolean).slice(0, 10)
        : [];

      const subtasks = Array.isArray(item.subtasks)
        ? item.subtasks
            .map((st) => {
              if (typeof st === 'string') return st.trim().slice(0, 200);
              if (st && typeof st === 'object' && typeof (st as { title?: unknown }).title === 'string') {
                return String((st as { title: string }).title).trim().slice(0, 200);
              }
              return '';
            })
            .filter(Boolean)
            .slice(0, 20)
        : [];

      return {
        title: title || 'Импортированная задача',
        description: String(item.description || '').trim().slice(0, 4000),
        type,
        priority,
        storyPoints,
        tags,
        subtasks,
        status,
        assigneeName: typeof item.assigneeName === 'string' ? item.assigneeName.trim().slice(0, 80) : undefined,
      };
    });

  if (tasks.length === 0) {
    throw new Error('В JSON-файле не найдено ни одной задачи для импорта.');
  }

  return { sourceProjectName, tasks };
}
