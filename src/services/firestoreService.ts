import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  limit,
  serverTimestamp,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, type User } from '../firebase';
import type {
  OpenCodeConfig,
  OpenCodeSessionRecord,
  PipelineFeedbackVerdict,
  PipelineIdeaItem,
  PipelineMode,
  PipelineRunRecord,
  PipelineSolutionVariant,
  PipelineTestCheckItem,
  ProgressReport,
  Project,
  SubtaskItem,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TaskType,
} from '../types';

function cleanId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '');
}

function sanitizeSubtasks(subtasks: SubtaskItem[]): SubtaskItem[] {
  return subtasks
    .filter((s) => s.title && s.title.trim().length > 0)
    .slice(0, 20)
    .map((s, idx) => ({
      id: (s.id || `sub_${idx}_${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 64) || `sub_${idx}`,
      title: s.title.trim().slice(0, 200),
      done: Boolean(s.done),
    }));
}

function sanitizeStringList(items: string[], maxItems: number, maxLen: number): string[] {
  return items
    .map((s) => String(s || '').trim().slice(0, maxLen))
    .filter((s) => s.length > 0)
    .slice(0, maxItems);
}

export async function ensureUserProfile(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const snap = await getDoc(userRef);
    const displayName = (user.displayName || user.email || 'Инженер').trim().slice(0, 120);
    const email = (user.email || '').trim().slice(0, 200);
    const photoURL = (user.photoURL || '').trim().slice(0, 500);

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        email,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadOpenCodeConfig(uid: string): Promise<OpenCodeConfig | null> {
  const path = `users/${uid}/settings/opencode`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'opencode'));
    if (!snap.exists()) return null;
    return snap.data() as OpenCodeConfig;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveOpenCodeConfig(
  uid: string,
  config: Omit<OpenCodeConfig, 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const path = `users/${uid}/settings/opencode`;
  const ref = doc(db, 'users', uid, 'settings', 'opencode');
  try {
    const existing = await getDoc(ref);
    const rawTimeout = Number(config.timeoutMs);
    const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.min(120000, Math.max(5000, Math.round(rawTimeout)))
      : 25000;

    const payload = {
      mode: config.mode,
      serverUrl: config.serverUrl.trim().slice(0, 300),
      providerId: (config.providerId || 'google').trim().slice(0, 80),
      modelId: (config.modelId || 'gemini-4-hydrogen').trim().slice(0, 120),
      workspacePath: config.workspacePath.trim().slice(0, 300),
      gitBranch: (config.gitBranch || '').trim().slice(0, 120),
      timeoutMs,
      autoSyncProgress: Boolean(config.autoSyncProgress),
    };

    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function toMillis(ts: unknown): number {
  if (!ts || typeof ts !== 'object') return 0;
  const obj = ts as { toMillis?: () => number; seconds?: number };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  return 0;
}

export function subscribeProjects(
  uid: string,
  onData: (projects: Project[]) => void,
): Unsubscribe {
  const path = 'projects';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(30),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: Project[] = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Project, 'id'>),
        }))
        .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function createProject(
  uid: string,
  input: { key: string; name: string; description: string; activeSprintName: string },
): Promise<Project> {
  const id = cleanId('proj');
  const path = `projects/${id}`;
  const cleanKey = input.key
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10) || 'KOD';
  const normalizedKey = cleanKey.length < 2 ? `${cleanKey}1` : cleanKey;

  const projectData = {
    ownerId: uid,
    key: normalizedKey,
    name: input.name.trim().slice(0, 100) || 'Новый проект',
    description: input.description.trim().slice(0, 500),
    activeSprintName: input.activeSprintName.trim().slice(0, 80) || 'Спринт 1',
    taskCounter: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'projects', id), projectData);
    return { id, ...projectData };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectMeta(
  projectId: string,
  input: { name: string; description: string; activeSprintName: string },
): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      name: input.name.trim().slice(0, 100) || 'Проект',
      description: input.description.trim().slice(0, 500),
      activeSprintName: input.activeSprintName.trim().slice(0, 80) || 'Спринт 1',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeTasks(
  uid: string,
  projectId: string,
  onData: (tasks: TaskItem[]) => void,
): Unsubscribe {
  const path = `projects/${projectId}/tasks`;
  const q = query(
    collection(db, 'projects', projectId, 'tasks'),
    where('ownerId', '==', uid),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: TaskItem[] = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TaskItem, 'id'>),
        }))
        .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function createTask(
  uid: string,
  project: Project,
  input: {
    title: string;
    description: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    type?: TaskType;
    storyPoints?: number;
    sprintName?: string;
    assigneeName?: string;
    subtasks?: SubtaskItem[];
    tags?: string[];
    aiGenerated?: boolean;
  },
): Promise<void> {
  const nextNumber = (project.taskCounter || 0) + 1;
  const issueKey = `${project.key}-${nextNumber}`.slice(0, 20);
  const taskId = cleanId('task');
  const path = `projects/${project.id}/tasks/${taskId}`;

  const subtasks = sanitizeSubtasks(input.subtasks || []);
  const status: TaskStatus = input.status || 'todo';
  const progressPercent =
    status === 'done'
      ? 100
      : subtasks.length > 0
        ? Math.round((subtasks.filter((s) => s.done).length / subtasks.length) * 100)
        : status === 'in_review'
          ? 80
          : status === 'in_progress'
            ? 40
            : 0;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'projects', project.id), {
      taskCounter: nextNumber,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'projects', project.id, 'tasks', taskId), {
      projectId: project.id,
      ownerId: uid,
      issueKey,
      title: input.title.trim().slice(0, 180) || 'Новая задача',
      description: input.description.trim().slice(0, 4000),
      status,
      priority: input.priority || 'medium',
      type: input.type || 'feature',
      storyPoints: Math.min(100, Math.max(0, Math.round(input.storyPoints ?? 3))),
      sprintName: (input.sprintName ?? project.activeSprintName).trim().slice(0, 80),
      assigneeName: (input.assigneeName || 'Не назначен').trim().slice(0, 80),
      progressPercent,
      subtasks,
      tags: sanitizeStringList(input.tags || [], 10, 40),
      aiGenerated: Boolean(input.aiGenerated),
      opencodeSessionId: '',
      opencodeStatus: 'none',
      opencodeSummary: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createTasksBatch(
  uid: string,
  project: Project,
  items: Array<{
    title: string;
    description: string;
    type: TaskType;
    priority: TaskPriority;
    storyPoints: number;
    tags: string[];
    subtasks: string[];
    assigneeName?: string;
    status?: TaskStatus;
  }>,
): Promise<void> {
  if (items.length === 0) return;
  const path = `projects/${project.id}/tasks`;
  try {
    const batch = writeBatch(db);
    let counter = project.taskCounter || 0;

    for (const item of items.slice(0, 15)) {
      counter += 1;
      const taskId = cleanId('task');
      const issueKey = `${project.key}-${counter}`.slice(0, 20);
      const subtasks: SubtaskItem[] = item.subtasks.slice(0, 20).map((title, idx) => ({
        id: `sub_${idx}_${Date.now()}`,
        title: title.trim().slice(0, 200),
        done: false,
      }));
      const status: TaskStatus = item.status || 'todo';
      const progressPercent = status === 'done' ? 100 : status === 'in_progress' ? 35 : 0;

      batch.set(doc(db, 'projects', project.id, 'tasks', taskId), {
        projectId: project.id,
        ownerId: uid,
        issueKey,
        title: item.title.trim().slice(0, 180) || 'AI Задача',
        description: item.description.trim().slice(0, 4000),
        status,
        priority: item.priority || 'medium',
        type: item.type || 'feature',
        storyPoints: Math.min(100, Math.max(0, Math.round(item.storyPoints || 3))),
        sprintName: project.activeSprintName.slice(0, 80),
        assigneeName: (item.assigneeName || 'Команда').slice(0, 80),
        progressPercent,
        subtasks,
        tags: sanitizeStringList(item.tags || [], 10, 40),
        aiGenerated: true,
        opencodeSessionId: '',
        opencodeStatus: 'none',
        opencodeSummary: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'projects', project.id), {
      taskCounter: counter,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateTaskStatus(
  projectId: string,
  taskId: string,
  status: TaskStatus,
  currentProgress: number,
): Promise<void> {
  const path = `projects/${projectId}/tasks/${taskId}`;
  const progressPercent =
    status === 'done'
      ? 100
      : status === 'in_review'
        ? Math.max(80, currentProgress)
        : status === 'in_progress'
          ? Math.max(30, Math.min(90, currentProgress || 30))
          : status === 'todo'
            ? Math.min(20, currentProgress)
            : 0;
  try {
    await updateDoc(doc(db, 'projects', projectId, 'tasks', taskId), {
      status,
      progressPercent,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTaskDetails(
  projectId: string,
  taskId: string,
  patch: {
    title: string;
    description: string;
    priority: TaskPriority;
    type: TaskType;
    storyPoints: number;
    sprintName: string;
    assigneeName: string;
    subtasks: SubtaskItem[];
    tags: string[];
    progressPercent: number;
    status: TaskStatus;
  },
): Promise<void> {
  const path = `projects/${projectId}/tasks/${taskId}`;
  try {
    await updateDoc(doc(db, 'projects', projectId, 'tasks', taskId), {
      title: patch.title.trim().slice(0, 180) || 'Без названия',
      description: patch.description.trim().slice(0, 4000),
      priority: patch.priority,
      type: patch.type,
      storyPoints: Math.min(100, Math.max(0, Math.round(patch.storyPoints))),
      sprintName: patch.sprintName.trim().slice(0, 80),
      assigneeName: patch.assigneeName.trim().slice(0, 80),
      subtasks: sanitizeSubtasks(patch.subtasks),
      tags: sanitizeStringList(patch.tags, 10, 40),
      progressPercent: Math.min(100, Math.max(0, Math.round(patch.progressPercent))),
      status: patch.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
  const path = `projects/${projectId}/tasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeProgressReports(
  uid: string,
  projectId: string,
  onData: (reports: ProgressReport[]) => void,
): Unsubscribe {
  const path = `projects/${projectId}/progressReports`;
  const q = query(
    collection(db, 'projects', projectId, 'progressReports'),
    where('ownerId', '==', uid),
    limit(15),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ProgressReport, 'id'>),
          }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)),
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function saveProgressReport(
  uid: string,
  projectId: string,
  report: Omit<ProgressReport, 'id' | 'projectId' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const id = cleanId('rep');
  const path = `projects/${projectId}/progressReports/${id}`;
  try {
    await setDoc(doc(db, 'projects', projectId, 'progressReports', id), {
      projectId,
      ownerId: uid,
      health: report.health,
      completionRate: Math.min(100, Math.max(0, Math.round(report.completionRate))),
      summary: report.summary.trim().slice(0, 3000) || 'Отчёт сформирован.',
      bottlenecks: sanitizeStringList(report.bottlenecks, 10, 300),
      recommendations: sanitizeStringList(report.recommendations, 10, 300),
      providerUsed: report.providerUsed.trim().slice(0, 80) || 'AI',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeOpenCodeSessions(
  uid: string,
  projectId: string,
  onData: (sessions: OpenCodeSessionRecord[]) => void,
): Unsubscribe {
  const path = `projects/${projectId}/opencodeSessions`;
  const q = query(
    collection(db, 'projects', projectId, 'opencodeSessions'),
    where('ownerId', '==', uid),
    limit(25),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<OpenCodeSessionRecord, 'id'>),
          }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)),
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function recordOpenCodeDispatchResult(
  uid: string,
  projectId: string,
  task: TaskItem,
  payload: {
    externalSessionId: string;
    providerId: string;
    modelId: string;
    prompt: string;
    output: string;
    status: 'completed' | 'failed' | 'cancelled';
  },
  options?: {
    targetStatus?: TaskStatus;
    autoAdvance?: boolean;
    completeSubtasks?: boolean;
  },
): Promise<{ nextStatus: TaskStatus; nextProgress: number }> {
  const sessionId = cleanId('ocs');
  const path = `projects/${projectId}/opencodeSessions/${sessionId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'projects', projectId, 'opencodeSessions', sessionId), {
      projectId,
      ownerId: uid,
      taskId: task.id,
      taskKey: task.issueKey,
      externalSessionId: payload.externalSessionId.slice(0, 128),
      providerId: (payload.providerId || 'google').slice(0, 80),
      modelId: (payload.modelId || 'gemini-4-hydrogen').slice(0, 120),
      prompt: (payload.prompt || task.title || 'OpenCode').slice(0, 4000),
      output: payload.output.slice(0, 8000),
      status: payload.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    let nextStatus: TaskStatus = task.status;
    if (payload.status === 'completed') {
      if (options?.targetStatus) {
        nextStatus = options.targetStatus;
      } else if (options?.autoAdvance !== false) {
        if (task.status === 'backlog' || task.status === 'todo') {
          nextStatus = 'in_progress';
        } else if (task.status === 'in_progress') {
          nextStatus = 'in_review';
        } else if (task.status === 'in_review') {
          nextStatus = 'done';
        }
      }
    }

    const shouldCompleteSubtasks =
      payload.status === 'completed' &&
      (options?.completeSubtasks || nextStatus === 'done');

    const updatedSubtasks = shouldCompleteSubtasks
      ? sanitizeSubtasks((task.subtasks || []).map((s) => ({ ...s, done: true })))
      : sanitizeSubtasks(task.subtasks || []);

    const nextProgress =
      payload.status !== 'completed'
        ? task.progressPercent
        : nextStatus === 'done'
          ? 100
          : nextStatus === 'in_review'
            ? Math.max(task.progressPercent, 85)
            : Math.max(task.progressPercent, 65);

    batch.update(doc(db, 'projects', projectId, 'tasks', task.id), {
      opencodeSessionId: payload.externalSessionId.slice(0, 128) || sessionId,
      opencodeStatus: payload.status,
      opencodeSummary: payload.output.slice(0, 2000),
      status: nextStatus,
      progressPercent: nextProgress,
      subtasks: updatedSubtasks,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { nextStatus, nextProgress };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedStarterWorkspace(uid: string, userName: string): Promise<Project> {
  const project = await createProject(uid, {
    key: 'KOD',
    name: 'KodaDesk Platform',
    description: 'Основной проект разработки с интеграцией OpenCode-провайдера и автоматическим AI-трекингом.',
    activeSprintName: 'Спринт 14 · OpenCode Core',
  });

  await createTasksBatch(uid, project, [
    {
      title: 'Настроить проксирование сессий opencode serve',
      description: 'Обеспечить безопасное подключение к локальному OpenCode HTTP-серверу (порт 4096) и потоковую передачу статуса выполнения задач.',
      type: 'feature',
      priority: 'critical',
      storyPoints: 5,
      tags: ['opencode', 'backend', 'api'],
      subtasks: [
        'Проверить эндпоинт GET /provider на локальном сервере',
        'Реализовать POST /session и отправку промпта в /message',
        'Обработать таймауты и коды ошибок подключения',
      ],
      assigneeName: userName,
      status: 'in_progress',
    },
    {
      title: 'Автоматическая декомпозиция эпиков через AI',
      description: 'Добавить мастер генерации задач из текстового описания фичи с оценкой Story Points и разбивкой на чек-листы.',
      type: 'feature',
      priority: 'high',
      storyPoints: 5,
      tags: ['ai', 'workflow'],
      subtasks: [
        'Подготовить JSON-схему структуры задач',
        'Добавить предпросмотр и редактирование перед импортом',
      ],
      assigneeName: userName,
      status: 'in_review',
    },
    {
      title: 'Исправить выравнивание числовых колонок в бэклоге',
      description: 'Использовать tabular-nums и JetBrains Mono для ключей задач и Story Points в таблице спринта.',
      type: 'bug',
      priority: 'medium',
      storyPoints: 2,
      tags: ['ui', 'typography'],
      subtasks: ['Применить tabular-nums к ячейкам Story Points'],
      assigneeName: userName,
      status: 'done',
    },
    {
      title: 'AI-радар рисков и узких мест спринта',
      description: 'Анализ распределения задач по статусам и формирование рекомендаций по разблокировке команды.',
      type: 'research',
      priority: 'high',
      storyPoints: 3,
      tags: ['ai', 'analytics'],
      subtasks: [
        'Собрать агрегаты выполнения по Story Points',
        'Сохранить историю отчётов прогресса в Firestore',
      ],
      assigneeName: 'Команда',
      status: 'todo',
    },
  ]);

  return project;
}

export function subscribePipelineRuns(
  uid: string,
  projectId: string,
  onData: (runs: PipelineRunRecord[]) => void,
): Unsubscribe {
  const path = `projects/${projectId}/pipelineRuns`;
  const q = query(
    collection(db, 'projects', projectId, 'pipelineRuns'),
    where('ownerId', '==', uid),
    limit(20),
  );
  return onSnapshot(
    q,
    (snap) => {
      const runs = snap.docs
        .map((d) => {
          const raw = d.data() as Record<string, unknown>;
          let ideas: PipelineIdeaItem[] = [];
          let variants: PipelineSolutionVariant[] = [];
          let testChecklist: PipelineTestCheckItem[] = [];
          try {
            const parsed = JSON.parse(String(raw.payloadJson || '{}')) as {
              ideas?: PipelineIdeaItem[];
              variants?: PipelineSolutionVariant[];
              testChecklist?: PipelineTestCheckItem[];
            };
            ideas = Array.isArray(parsed.ideas) ? parsed.ideas : [];
            variants = Array.isArray(parsed.variants) ? parsed.variants : [];
            testChecklist = Array.isArray(parsed.testChecklist) ? parsed.testChecklist : [];
          } catch {
            // fallback to empty arrays
          }
          return {
            id: d.id,
            projectId: String(raw.projectId || projectId),
            ownerId: String(raw.ownerId || uid),
            topic: String(raw.topic || 'Сессия пайплайна'),
            linkedTaskId: String(raw.linkedTaskId || ''),
            linkedTaskKey: String(raw.linkedTaskKey || ''),
            activeMode: (raw.activeMode as PipelineMode) || 'ideas',
            selectedIdeaId: String(raw.selectedIdeaId || ''),
            selectedVariantId: String(raw.selectedVariantId || ''),
            usefulnessRating: Number(raw.usefulnessRating) || 0,
            verdict: (raw.verdict as PipelineFeedbackVerdict) || 'pending',
            feedbackNotes: String(raw.feedbackNotes || ''),
            aiRefinementPlan: String(raw.aiRefinementPlan || ''),
            providerUsed: String(raw.providerUsed || ''),
            ideas,
            variants,
            testChecklist,
            createdAt: raw.createdAt,
            updatedAt: raw.updatedAt,
          } satisfies PipelineRunRecord;
        })
        .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
      onData(runs);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function savePipelineRun(
  uid: string,
  projectId: string,
  run: Omit<PipelineRunRecord, 'projectId' | 'ownerId' | 'createdAt' | 'updatedAt' | 'id'> & {
    id?: string;
  },
): Promise<string> {
  const runId = (run.id && run.id.replace(/[^a-zA-Z0-9_\-]/g, '')) || cleanId('pipe');
  const path = `projects/${projectId}/pipelineRuns/${runId}`;
  const ref = doc(db, 'projects', projectId, 'pipelineRuns', runId);
  const payloadJson = JSON.stringify({
    ideas: run.ideas || [],
    variants: run.variants || [],
    testChecklist: run.testChecklist || [],
  }).slice(0, 24000);

  const fields = {
    topic: (run.topic || 'Сессия AI-пайплайна').trim().slice(0, 240) || 'Сессия AI-пайплайна',
    linkedTaskId: (run.linkedTaskId || '').slice(0, 128),
    linkedTaskKey: (run.linkedTaskKey || '').slice(0, 20),
    activeMode: run.activeMode,
    selectedIdeaId: (run.selectedIdeaId || '').slice(0, 80),
    selectedVariantId: (run.selectedVariantId || '').slice(0, 80),
    usefulnessRating: Math.min(5, Math.max(0, Math.round(run.usefulnessRating || 0))),
    verdict: run.verdict || 'pending',
    feedbackNotes: (run.feedbackNotes || '').trim().slice(0, 2000),
    aiRefinementPlan: (run.aiRefinementPlan || '').trim().slice(0, 4000),
    providerUsed: (run.providerUsed || '').trim().slice(0, 80),
    payloadJson,
  };

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        projectId,
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
    return runId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePipelineRun(projectId: string, runId: string): Promise<void> {
  const path = `projects/${projectId}/pipelineRuns/${runId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId, 'pipelineRuns', runId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

