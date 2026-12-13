import React, { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  CircleDot,
  Cpu,
  Loader2,
  Plus,
  RotateCcw,
  Terminal,
  X,
} from 'lucide-react';
import type { TaskItem, TaskStatus } from '../types';
import {
  PRIORITY_LABELS,
  PRIORITY_TEXT_COLORS,
  STATUS_COLUMNS,
  TYPE_LABELS,
} from '../constants/labels';

interface KanbanBoardProps {
  tasks: TaskItem[];
  dispatchingTaskId?: string | null;
  onSelectTask: (task: TaskItem) => void;
  onMoveTask: (task: TaskItem, newStatus: TaskStatus) => Promise<void>;
  onOpenNewTask: (defaultStatus: TaskStatus) => void;
  onDispatchOpenCode: (task: TaskItem) => void;
  onCancelOpenCode?: (taskId: string) => void;
}

export const KanbanBoard: React.FC<KanbanBoardProps> = ({
  tasks,
  dispatchingTaskId,
  onSelectTask,
  onMoveTask,
  onOpenNewTask,
  onDispatchOpenCode,
  onCancelOpenCode,
}) => {
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<TaskStatus | null>(null);

  const handleDragStart = (e: React.DragEvent, taskId: string) => {
    setDraggedTaskId(taskId);
    e.dataTransfer.setData('text/plain', taskId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDrop = async (e: React.DragEvent, targetStatus: TaskStatus) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData('text/plain') || draggedTaskId;
    setDraggedTaskId(null);
    setDragOverColumn(null);
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (task && task.status !== targetStatus) {
      await onMoveTask(task, targetStatus);
    }
  };

  return (
    <div className="h-full overflow-x-auto pb-4">
      <div className="grid grid-cols-5 gap-4 min-w-[1140px] h-full">
        {STATUS_COLUMNS.map((col) => {
          const columnTasks = tasks.filter((t) => t.status === col.id);
          const totalSp = columnTasks.reduce((sum, t) => sum + (t.storyPoints || 0), 0);
          const isOver = dragOverColumn === col.id;

          return (
            <div
              key={col.id}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverColumn !== col.id) setDragOverColumn(col.id);
              }}
              onDragLeave={() => {
                if (dragOverColumn === col.id) setDragOverColumn(null);
              }}
              onDrop={(e) => void handleDrop(e, col.id)}
              className={`flex flex-col rounded-xl border transition-colors min-h-[420px] ${
                isOver
                  ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                  : 'border-slate-200 dark:border-slate-800/90 bg-slate-100/60 dark:bg-slate-900/40'
              }`}
            >
              {/* Column Header */}
              <div className="flex items-center justify-between px-3.5 py-3 border-b border-slate-200/80 dark:border-slate-800/80">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {col.label}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {columnTasks.length}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {totalSp} SP
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenNewTask(col.id)}
                    title={`Создать задачу в «${col.label}»`}
                    className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-slate-800 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Cards */}
              <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
                {columnTasks.length === 0 ? (
                  <div className="h-24 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500 text-center px-3">
                    Перетащите задачу сюда или нажмите +
                  </div>
                ) : (
                  columnTasks.map((task) => {
                    const doneSubtasks = task.subtasks.filter((s) => s.done).length;
                    return (
                      <div
                        key={task.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, task.id)}
                        onDragEnd={() => {
                          setDraggedTaskId(null);
                          setDragOverColumn(null);
                        }}
                        onClick={() => onSelectTask(task)}
                        className={`group cursor-pointer rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 hover:border-blue-500/60 dark:hover:border-blue-500/50 transition-colors ${
                          draggedTaskId === task.id ? 'opacity-50' : 'opacity-100'
                        }`}
                      >
                        {/* Top line: Issue Key + Story Points */}
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            <span>{task.issueKey}</span>
                            {task.aiGenerated && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                                  <Bot className="w-3 h-3" />
                                  AI
                                </span>
                              </>
                            )}
                          </div>
                          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {task.storyPoints} SP
                          </span>
                        </div>

                        {/* Title */}
                        <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug mb-2.5 line-clamp-2">
                          {task.title}
                        </h4>

                        {/* Progress Bar (thin, minimal) */}
                        <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mb-2.5">
                          <div
                            className={`h-full transition-all duration-200 ${
                              task.status === 'done'
                                ? 'bg-emerald-600'
                                : 'bg-blue-600'
                            }`}
                            style={{ width: `${task.progressPercent}%` }}
                          />
                        </div>

                        {/* Unboxed Metadata Line */}
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0 truncate">
                            <span
                              className={`inline-flex items-center gap-1 font-medium shrink-0 ${PRIORITY_TEXT_COLORS[task.priority]}`}
                            >
                              {task.priority === 'critical' ? (
                                <AlertTriangle className="w-3 h-3" />
                              ) : (
                                <CircleDot className="w-3 h-3" />
                              )}
                              {PRIORITY_LABELS[task.priority]}
                            </span>
                            <span aria-hidden="true" className="text-slate-400">
                              ·
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 truncate">
                              {TYPE_LABELS[task.type]}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {task.subtasks.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                {doneSubtasks}/{task.subtasks.length}
                              </span>
                            )}
                            <span>{task.progressPercent}%</span>
                          </div>
                        </div>

                        {/* OpenCode action row */}
                        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-500 dark:text-slate-400 truncate">
                            {task.assigneeName}
                          </span>
                          {dispatchingTaskId === task.id ? (
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                Выполняется
                              </span>
                              {onCancelOpenCode && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onCancelOpenCode(task.id);
                                  }}
                                  className="inline-flex items-center gap-0.5 text-red-600 dark:text-red-400 hover:underline whitespace-nowrap"
                                >
                                  <X className="w-3 h-3" />
                                  Отменить
                                </button>
                              )}
                            </div>
                          ) : task.opencodeStatus === 'failed' || task.opencodeStatus === 'cancelled' ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDispatchOpenCode(task);
                              }}
                              className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 hover:underline shrink-0 whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {task.opencodeStatus === 'cancelled' ? 'Отменено · Повтор' : 'Ошибка · Повтор'}
                            </button>
                          ) : task.opencodeStatus !== 'none' ? (
                            <span className="inline-flex items-center gap-1 font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                              <Cpu className="w-3 h-3" />
                              OpenCode · {task.opencodeStatus === 'completed' ? 'готов' : task.opencodeStatus}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDispatchOpenCode(task);
                              }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline transition-opacity shrink-0 whitespace-nowrap"
                            >
                              <Terminal className="w-3 h-3" />
                              В OpenCode
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
