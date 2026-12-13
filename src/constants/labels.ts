import type { SprintHealth, TaskPriority, TaskStatus, TaskType } from '../types';

export const STATUS_COLUMNS: { id: TaskStatus; label: string; shortLabel: string }[] = [
  { id: 'backlog', label: 'Бэклог', shortLabel: 'Бэклог' },
  { id: 'todo', label: 'К выполнению', shortLabel: 'К выполнению' },
  { id: 'in_progress', label: 'В работе', shortLabel: 'В работе' },
  { id: 'in_review', label: 'Ревью', shortLabel: 'Ревью' },
  { id: 'done', label: 'Готово', shortLabel: 'Готово' },
];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: 'Бэклог',
  todo: 'К выполнению',
  in_progress: 'В работе',
  in_review: 'Ревью',
  done: 'Готово',
};

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  critical: 'Критический',
  high: 'Высокий',
  medium: 'Средний',
  low: 'Низкий',
};

export const PRIORITY_TEXT_COLORS: Record<TaskPriority, string> = {
  critical: 'text-red-600 dark:text-red-400',
  high: 'text-amber-600 dark:text-amber-400',
  medium: 'text-blue-600 dark:text-blue-400',
  low: 'text-slate-500 dark:text-slate-400',
};

export const TYPE_LABELS: Record<TaskType, string> = {
  feature: 'Функция',
  bug: 'Баг',
  chore: 'Задача',
  research: 'Исследование',
};

export const HEALTH_LABELS: Record<SprintHealth, string> = {
  on_track: 'В графике',
  at_risk: 'Есть риски',
  blocked: 'Заблокирован',
};

export const HEALTH_TEXT_COLORS: Record<SprintHealth, string> = {
  on_track: 'text-emerald-600 dark:text-emerald-400',
  at_risk: 'text-amber-600 dark:text-amber-400',
  blocked: 'text-red-600 dark:text-red-400',
};
