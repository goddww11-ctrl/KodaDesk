import React, { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  CheckSquare,
  Cpu,
  Loader2,
  Play,
  Square,
  X,
} from 'lucide-react';
import type { OpenCodeConfig, Project, TaskItem, TaskStatus } from '../types';
import { PRIORITY_LABELS, PRIORITY_TEXT_COLORS, STATUS_LABELS } from '../constants/labels';
import {
  studyOpenTasks,
  type TaskExecutionPlanItem,
} from '../services/aiService';

interface StudyAndExecuteModalProps {
  open: boolean;
  project: Project;
  tasks: TaskItem[];
  openCodeConfig: OpenCodeConfig;
  onClose: () => void;
  onExecuteTask: (task: TaskItem, targetStatus: TaskStatus) => Promise<void>;
}

export const StudyAndExecuteModal: React.FC<StudyAndExecuteModalProps> = ({
  open,
  project,
  tasks,
  openCodeConfig,
  onClose,
  onExecuteTask,
}) => {
  const [studying, setStudying] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [overview, setOverview] = useState('');
  const [providerUsed, setProviderUsed] = useState('');
  const [plan, setPlan] = useState<TaskExecutionPlanItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [completedStatuses, setCompletedStatuses] = useState<Record<string, TaskStatus>>({});
  const [currentRunningId, setCurrentRunningId] = useState<string | null>(null);
  const [targetStatus, setTargetStatus] = useState<TaskStatus>('done');
  const [error, setError] = useState<string | null>(null);

  const openTasks = tasks.filter((t) => t.status !== 'done');

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCompletedStatuses({});
    setCurrentRunningId(null);
    const initialSelected: Record<string, boolean> = {};
    tasks
      .filter((t) => t.status !== 'done')
      .forEach((t) => {
        initialSelected[t.id] = true;
      });
    setSelectedIds(initialSelected);
  }, [open]);

  if (!open) return null;

  const handleStudy = async () => {
    setStudying(true);
    setError(null);
    try {
      const res = await studyOpenTasks({
        projectName: project.name,
        tasks: openTasks,
        config: openCodeConfig,
      });
      setOverview(res.overview);
      setPlan(res.orderedPlan);
      setProviderUsed(res.providerUsed);
      const nextSelected: Record<string, boolean> = {};
      res.orderedPlan.forEach((p) => {
        nextSelected[p.taskId] = true;
      });
      if (res.orderedPlan.length > 0) {
        setSelectedIds(nextSelected);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось изучить задачи.');
    } finally {
      setStudying(false);
    }
  };

  const handleExecuteSelected = async () => {
    const orderedIds =
      plan.length > 0
        ? plan.map((p) => p.taskId).filter((id) => selectedIds[id])
        : openTasks.map((t) => t.id).filter((id) => selectedIds[id]);

    if (orderedIds.length === 0) return;

    setExecuting(true);
    setError(null);
    try {
      for (const taskId of orderedIds) {
        const task = openTasks.find((t) => t.id === taskId);
        if (!task) continue;
        setCurrentRunningId(task.id);
        await onExecuteTask(task, targetStatus);
        setCompletedStatuses((prev) => ({ ...prev, [task.id]: targetStatus }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка при выполнении задачи.');
    } finally {
      setCurrentRunningId(null);
      setExecuting(false);
    }
  };

  const displayItems =
    plan.length > 0
      ? plan
          .map((p) => {
            const task = tasks.find((t) => t.id === p.taskId);
            return task ? { task, rationale: p.rationale, nextAction: p.nextAction } : null;
          })
          .filter((x): x is { task: TaskItem; rationale: string; nextAction: string } => Boolean(x))
      : openTasks.map((task) => ({
          task,
          rationale: `Приоритет: ${PRIORITY_LABELS[task.priority]} · Статус: ${STATUS_LABELS[task.status]}`,
          nextAction: 'Сформировать план реализации и обновить статус задачи',
        }));

  const selectedCount = displayItems.filter(
    (item) => selectedIds[item.task.id] && item.task.status !== 'done',
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Изучить и выполнить задачи · {project.key}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Открытых задач: {openTasks.length} · Провайдер:{' '}
              {openCodeConfig.mode === 'builtin_gemini'
                ? 'Встроенный AI (Gemini 4 Hydrogen)'
                : `OpenCode (${openCodeConfig.providerId}/${openCodeConfig.modelId})`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4">
            <div className="space-y-1 max-w-lg">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Шаг 1. AI-анализ приоритетов и зависимостей
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Изучает все открытые задачи проекта, выстраивает порядок выполнения и автоматически обновляет их статус после завершения.
              </p>
            </div>
            <button
              type="button"
              disabled={studying || executing || openTasks.length === 0}
              onClick={() => void handleStudy()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {studying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
              ) : (
                <Bot className="w-3.5 h-3.5 text-blue-500" />
              )}
              {studying ? 'Изучаем задачи...' : 'Изучить задачи через AI'}
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {overview && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Резюме анализа ({providerUsed})
              </div>
              <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                {overview}
              </p>
            </div>
          )}

          {displayItems.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Все задачи в этом проекте уже закрыты.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Очередь выполнения ({displayItems.length})</span>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5">
                    <span>После выполнения перевести в:</span>
                    <select
                      disabled={executing}
                      value={targetStatus}
                      onChange={(e) => setTargetStatus(e.target.value as TaskStatus)}
                      className="text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-2 py-1"
                    >
                      <option value="done">Готово (100%)</option>
                      <option value="in_review">Ревью (85%)</option>
                      <option value="in_progress">В работе (65%)</option>
                    </select>
                  </label>
                  <span className="font-mono tabular-nums">Выбрано: {selectedCount}</span>
                </div>
              </div>

              {displayItems.map(({ task, rationale, nextAction }, idx) => {
                const isSelected = Boolean(selectedIds[task.id]);
                const isRunning = currentRunningId === task.id;
                const appliedStatus = completedStatuses[task.id];
                const isDone = Boolean(appliedStatus) || task.status === 'done';

                return (
                  <div
                    key={task.id}
                    onClick={() => {
                      if (!executing && task.status !== 'done') {
                        setSelectedIds((prev) => ({ ...prev, [task.id]: !prev[task.id] }));
                      }
                    }}
                    className={`cursor-pointer rounded-lg border p-3.5 transition-colors ${
                      isRunning
                        ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/30'
                        : isDone
                          ? 'border-emerald-500/60 bg-emerald-50/20 dark:bg-emerald-950/20'
                          : isSelected
                            ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827]'
                            : 'border-slate-200 dark:border-slate-800 opacity-55'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 shrink-0">
                        {isRunning ? (
                          <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                        ) : isDone ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        ) : isSelected ? (
                          <CheckSquare className="w-4 h-4 text-blue-600" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-mono tabular-nums text-slate-400">
                              {String(idx + 1).padStart(2, '0')}.
                            </span>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                              {task.issueKey}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {task.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {appliedStatus
                                ? `Обновлено → ${STATUS_LABELS[appliedStatus]}`
                                : STATUS_LABELS[task.status]}
                            </span>
                            <span aria-hidden="true" className="text-slate-400">
                              ·
                            </span>
                            <span className={`text-xs font-medium ${PRIORITY_TEXT_COLORS[task.priority]}`}>
                              {PRIORITY_LABELS[task.priority]}
                            </span>
                          </div>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{rationale}</p>
                        <div className="text-xs text-blue-600 dark:text-blue-400">
                          Следующий шаг: {nextAction}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={executing}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 disabled:opacity-50"
          >
            Закрыть
          </button>
          <button
            type="button"
            disabled={executing || studying || selectedCount === 0}
            onClick={() => void handleExecuteSelected()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {executing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {executing
              ? 'Выполняем и обновляем статусы...'
              : `Выполнить выбранные (${selectedCount})`}
          </button>
        </div>
      </div>
    </div>
  );
};
