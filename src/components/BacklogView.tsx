import React, { useMemo, useRef, useState } from 'react';
import { Bot, Cpu, Download, Loader2, Plus, RotateCcw, Terminal, Upload, X } from 'lucide-react';
import type { TaskItem, TaskPriority, TaskStatus, TaskType } from '../types';
import {
  PRIORITY_LABELS,
  PRIORITY_TEXT_COLORS,
  STATUS_COLUMNS,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../constants/labels';

interface BacklogViewProps {
  tasks: TaskItem[];
  activeSprintName: string;
  dispatchingTaskId?: string | null;
  onSelectTask: (task: TaskItem) => void;
  onChangeStatus: (task: TaskItem, status: TaskStatus) => Promise<void>;
  onOpenNewTask: (status?: TaskStatus) => void;
  onDispatchOpenCode: (task: TaskItem) => void;
  onCancelOpenCode?: (taskId: string) => void;
  onExportCsv?: () => void;
  onExportJson?: () => void;
  onImportJson?: (rawJson: string) => Promise<void>;
}

export const BacklogView: React.FC<BacklogViewProps> = ({
  tasks,
  activeSprintName,
  dispatchingTaskId,
  onSelectTask,
  onChangeStatus,
  onOpenNewTask,
  onDispatchOpenCode,
  onCancelOpenCode,
  onExportCsv,
  onExportJson,
  onImportJson,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | TaskType>('all');

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      return true;
    });
  }, [tasks, statusFilter, priorityFilter, typeFilter]);

  const totalSp = filtered.reduce((acc, t) => acc + (t.storyPoints || 0), 0);
  const doneSp = filtered
    .filter((t) => t.status === 'done')
    .reduce((acc, t) => acc + (t.storyPoints || 0), 0);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Все ({tasks.length})
            </button>
            {STATUS_COLUMNS.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === st.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 px-2.5 py-1.5"
          >
            <option value="all">Приоритет: все</option>
            <option value="critical">Критический</option>
            <option value="high">Высокий</option>
            <option value="medium">Средний</option>
            <option value="low">Низкий</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | TaskType)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 px-2.5 py-1.5"
          >
            <option value="all">Тип: все</option>
            <option value="feature">Функция</option>
            <option value="bug">Баг</option>
            <option value="chore">Задача</option>
            <option value="research">Исследование</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mr-2">
            {activeSprintName} · {doneSp}/{totalSp} SP
          </div>

          {onExportCsv && (
            <button
              type="button"
              onClick={onExportCsv}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="Экспорт таблицы задач в CSV"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          )}

          {onExportJson && (
            <button
              type="button"
              onClick={onExportJson}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="Полный JSON-бэкап проекта"
            >
              <Download className="w-3.5 h-3.5" />
              Бэкап JSON
            </button>
          )}

          {onImportJson && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setImporting(true);
                  try {
                    const text = await file.text();
                    await onImportJson(text);
                  } finally {
                    setImporting(false);
                  }
                }}
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                title="Восстановить или импортировать задачи из JSON-бэкапа"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing ? 'Импорт...' : 'Импорт JSON'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onOpenNewTask('backlog')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            В бэклог
          </button>
        </div>
      </div>

      {/* High-Density Table */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/50">
                <th className="py-2.5 px-4 w-28">Ключ</th>
                <th className="py-2.5 px-4">Задача</th>
                <th className="py-2.5 px-4 w-28">Тип</th>
                <th className="py-2.5 px-4 w-32">Приоритет</th>
                <th className="py-2.5 px-4 w-36">Статус</th>
                <th className="py-2.5 px-4 w-24 text-right">Прогресс</th>
                <th className="py-2.5 px-4 w-16 text-right">SP</th>
                <th className="py-2.5 px-4 w-36 text-right">OpenCode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    Задачи по выбранным фильтрам не найдены.
                  </td>
                </tr>
              ) : (
                filtered.map((task) => (
                  <tr
                    key={task.id}
                    onClick={() => onSelectTask(task)}
                    className="h-11 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="px-4 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        {task.issueKey}
                        {task.aiGenerated && <Bot className="w-3.5 h-3.5 text-blue-500" />}
                      </span>
                    </td>
                    <td className="px-4 font-medium text-slate-900 dark:text-slate-100 max-w-md truncate">
                      {task.title}
                    </td>
                    <td className="px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {TYPE_LABELS[task.type]}
                    </td>
                    <td className={`px-4 text-xs font-medium whitespace-nowrap ${PRIORITY_TEXT_COLORS[task.priority]}`}>
                      {PRIORITY_LABELS[task.priority]}
                    </td>
                    <td
                      className="px-4 whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <select
                        value={task.status}
                        onChange={(e) => void onChangeStatus(task, e.target.value as TaskStatus)}
                        className="text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-2 py-1"
                      >
                        {STATUS_COLUMNS.map((c) => (
                          <option key={c.id} value={c.id}>
                            {STATUS_LABELS[c.id]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {task.progressPercent}%
                    </td>
                    <td className="px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">
                      {task.storyPoints}
                    </td>
                    <td
                      className="px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {dispatchingTaskId === task.id ? (
                        <div className="inline-flex items-center justify-end gap-2">
                          <span className="inline-flex items-center gap-1 text-xs font-mono text-blue-600 dark:text-blue-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Выполняется
                          </span>
                          {onCancelOpenCode && (
                            <button
                              type="button"
                              onClick={() => onCancelOpenCode(task.id)}
                              className="inline-flex items-center gap-0.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                            >
                              <X className="w-3.5 h-3.5" />
                              Отмена
                            </button>
                          )}
                        </div>
                      ) : task.opencodeStatus === 'failed' || task.opencodeStatus === 'cancelled' ? (
                        <button
                          type="button"
                          onClick={() => onDispatchOpenCode(task)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {task.opencodeStatus === 'cancelled' ? 'Отменено · Повтор' : 'Ошибка · Повтор'}
                        </button>
                      ) : task.opencodeStatus !== 'none' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-600 dark:text-emerald-400">
                          <Cpu className="w-3.5 h-3.5" />
                          {task.opencodeStatus === 'completed' ? 'Готов' : task.opencodeStatus}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onDispatchOpenCode(task)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <Terminal className="w-3.5 h-3.5" />
                          Запустить
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
