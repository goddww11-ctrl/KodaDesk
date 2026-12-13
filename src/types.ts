export type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';
export type TaskType = 'feature' | 'bug' | 'chore' | 'research';
export type OpenCodeTaskStatus = 'none' | 'queued' | 'running' | 'completed' | 'failed';
export type OpenCodeMode = 'builtin_gemini' | 'local_server' | 'zen_gateway';
export type SprintHealth = 'on_track' | 'at_risk' | 'blocked';

export interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
}

export interface Project {
  id: string;
  ownerId: string;
  key: string;
  name: string;
  description: string;
  activeSprintName: string;
  taskCounter: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskItem {
  id: string;
  projectId: string;
  ownerId: string;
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
  subtasks: SubtaskItem[];
  tags: string[];
  aiGenerated: boolean;
  opencodeSessionId: string;
  opencodeStatus: OpenCodeTaskStatus;
  opencodeSummary: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProgressReport {
  id: string;
  projectId: string;
  ownerId: string;
  health: SprintHealth;
  completionRate: number;
  summary: string;
  bottlenecks: string[];
  recommendations: string[];
  providerUsed: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OpenCodeConfig {
  ownerId: string;
  mode: OpenCodeMode;
  serverUrl: string;
  providerId: string;
  modelId: string;
  workspacePath: string;
  autoSyncProgress: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OpenCodeSessionRecord {
  id: string;
  projectId: string;
  ownerId: string;
  taskId: string;
  taskKey: string;
  externalSessionId: string;
  providerId: string;
  modelId: string;
  prompt: string;
  output: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GeneratedTaskDraft {
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  storyPoints: number;
  tags: string[];
  subtasks: string[];
  selected: boolean;
}

export interface OpenCodeProviderCatalogItem {
  providerId: string;
  providerName: string;
  models: { id: string; name: string; context?: string }[];
}
