import React, { useEffect, useState } from 'react';
import {
  Bot,
  CheckSquare,
  Cpu,
  FlaskConical,
  GitBranch,
  Plus,
  RotateCcw,
  Send,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  OpenCodeConfig,
  PipelineMode,
  SubtaskItem,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TaskType,
} from '../types';
import { STATUS_COLUMNS } from '../constants/labels';
import { generateSubtasksForTask } from '../services/aiService';

interface TaskDrawerProps {
  task: TaskItem | null;
  openCodeConfig: OpenCodeConfig;
  onClose: () => void;
  onSave: (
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
  ) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  onDispatchOpenCode: (task: TaskItem, targetStatus?: TaskStatus) => Promise<void>;
  onCancelOpenCode: (taskId: string) => void;
  onFollowUpOpenCode: (task: TaskItem, instruction: string) => Promise<void>;
  onOpenInPipeline: (task: TaskItem, mode: PipelineMode) => void;
  isDispatchingOpenCode: boolean;
}

export const TaskDrawer: React.FC<TaskDrawerProps> = ({
  task,
  openCodeConfig,
  onClose,
  onSave,
  onDelete,
  onDispatchOpenCode,
  onCancelOpenCode,
  onFollowUpOpenCode,
  onOpenInPipeline,
  isDispatchingOpenCode,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [type, setType] = useState<TaskType>('feature');
  const [storyPoints, setStoryPoints] = useState(3);
  const [sprintName, setSprintName] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  const [subtasks, setSubtasks] = useState<SubtaskItem[]>([]);
  const [tagsText, setTagsText] = useState('');
  const [newSubtask, setNewSubtask] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [aiSubtaskLoading, setAiSubtaskLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [followUpText, setFollowUpText] = useState('');

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setDescription(task.description);
    setStatus(task.status);
    setPriority(task.priority);
    setType(task.type);
    setStoryPoints(task.storyPoints);
    setSprintName(task.sprintName);
    setAssigneeName(task.assigneeName);
    setProgressPercent(task.progressPercent);
    setSubtasks(task.subtasks || []);
    setTagsText((task.tags || []).join(', '));
    setConfirmDelete(false);
    setAiError(null);
    setFollowUpText('');
  }, [task]);

  if (!task) return null;

  const toggleSubtask = (id: string) => {
    const next = subtasks.map((s) => (s.id === id ? { ...s, done: !s.done } : s));
    setSubtasks(next);
    if (next.length > 0) {
      const pct = Math.round((next.filter((s) => s.done).length / next.length) * 100);
      setProgressPercent(pct);
    }
  };

  const addSubtask = () => {
    if (!newSubtask.trim()) return;
    const next = [
      ...subtasks,
      {
        id: `sub_${Date.now()}`,
        title: newSubtask.trim().slice(0, 200),
        done: false,
      },
    ].slice(0, 20);
    setSubtasks(next);
    setNewSubtask('');
  };

  const removeSubtask = (id: string) => {
    setSubtasks(subtasks.filter((s) => s.id !== id));
  };

  const handleGenerateSubtasks = async () => {
    setAiSubtaskLoading(true);
    setAiError(null);
    try {
      const titles = await generateSubtasksForTask({
        title,
        description,
        type,
        config: openCodeConfig,
      });
      const merged = [
        ...subtasks,
        ...titles.map((t, i) => ({
          id: `aisub_${Date.now()}_${i}`,
          title: t.slice(0, 200),
          done: false,
        })),
      ].slice(0, 20);
      setSubtasks(merged);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Ошибка AI');
    } finally {
      setAiSubtaskLoading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const tags = tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10);
      await onSave(task.id, {
        title,
        description,
        priority,
        type,
        storyPoints,
        sprintName,
        assigneeName,
        subtasks,
        tags,
        progressPercent,
        status,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]">
      <div className="w-full max-w-2xl h-full bg-white dark:bg-[#0F172A] border-l border-slate-200 dark:border-slate-800 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-900 dark:text-slate-100">{task.issueKey}</span>
            <span aria-hidden="true">·</span>
            <span>{task.sprintName}</span>
            {task.aiGenerated && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                  <Bot className="w-3.5 h-3.5" />
                  Создана AI
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                title="Удалить задачу"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void onDelete(task.id)}
                  className="px-2.5 py-1 text-xs font-medium rounded-md bg-red-600 text-white hover:bg-red-700"
                >
                  Подтвердить удаление
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2 py-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
                >
                  Отмена
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Заголовок задачи
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full text-base font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Статус
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
              >
                {STATUS_COLUMNS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Приоритет
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
              >
                <option value="critical">Критический</option>
                <option value="high">Высокий</option>
                <option value="medium">Средний</option>
                <option value="low">Низкий</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Тип
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as TaskType)}
                className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
              >
                <option value="feature">Функция</option>
                <option value="bug">Баг</option>
                <option value="chore">Задача</option>
                <option value="research">Исследование</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Story Points
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={storyPoints}
                onChange={(e) => setStoryPoints(Number(e.target.value) || 0)}
                className="w-full text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Исполнитель
              </label>
              <input
                type="text"
                value={assigneeName}
                onChange={(e) => setAssigneeName(e.target.value)}
                className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Спринт
              </label>
              <input
                type="text"
                value={sprintName}
                onChange={(e) => setSprintName(e.target.value)}
                className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Прогресс ({progressPercent}%)
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={progressPercent}
                onChange={(e) => setProgressPercent(Number(e.target.value))}
                className="w-full mt-2 accent-blue-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Техническое описание
            </label>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Теги (через запятую)
            </label>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="backend, opencode, auth"
              className="w-full text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2"
            />
          </div>

          {/* Subtasks + AI breakdown */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Чек-лист подзадач ({subtasks.filter((s) => s.done).length}/{subtasks.length})
              </h3>
              <button
                type="button"
                disabled={aiSubtaskLoading}
                onClick={() => void handleGenerateSubtasks()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <Bot className="w-3.5 h-3.5 text-blue-500" />
                {aiSubtaskLoading ? 'Генерация...' : 'Разбить через AI'}
              </button>
            </div>

            {aiError && (
              <p className="text-xs text-red-600 dark:text-red-400">{aiError}</p>
            )}

            <div className="space-y-1.5">
              {subtasks.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => toggleSubtask(st.id)}
                    className="flex items-center gap-2.5 text-left flex-1 min-w-0"
                  >
                    {st.done ? (
                      <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span
                      className={`text-sm truncate ${
                        st.done
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {st.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSubtask(st.id)}
                    className="text-slate-400 hover:text-red-500 p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSubtask();
                  }
                }}
                placeholder="Добавить подзадачу..."
                className="flex-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2"
              />
              <button
                type="button"
                onClick={addSubtask}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить
              </button>
            </div>
          </div>

          {/* OpenCode Integration Panel */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-blue-500" />
                  Агент OpenCode
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Провайдер: {openCodeConfig.providerId}/{openCodeConfig.modelId}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenInPipeline(task, 'solutions')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <GitBranch className="w-3.5 h-3.5 text-blue-500" />
                  Варианты решения
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInPipeline(task, 'feedback')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-emerald-500" />
                  Тесты и фидбек
                </button>
                {isDispatchingOpenCode ? (
                  <button
                    type="button"
                    onClick={() => onCancelOpenCode(task.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    Отменить выполнение
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void onDispatchOpenCode(task)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      {task.opencodeStatus === 'failed' || task.opencodeStatus === 'cancelled' ? (
                        <RotateCcw className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <Terminal className="w-3.5 h-3.5" />
                      )}
                      {task.opencodeStatus === 'failed' || task.opencodeStatus === 'cancelled'
                        ? 'Повторить в OpenCode'
                        : 'В OpenCode'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDispatchOpenCode(task, 'done')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                    >
                      Выполнить → Готово
                    </button>
                  </>
                )}
              </div>
            </div>

            {task.opencodeSummary && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 p-3.5 space-y-3">
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Сессия: {task.opencodeSessionId || 'local'} · Статус:{' '}
                  <span
                    className={
                      task.opencodeStatus === 'completed'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : task.opencodeStatus === 'failed'
                          ? 'text-red-600 dark:text-red-400'
                          : task.opencodeStatus === 'cancelled'
                            ? 'text-amber-600 dark:text-amber-400'
                            : ''
                    }
                  >
                    {task.opencodeStatus === 'completed'
                      ? 'Выполнено'
                      : task.opencodeStatus === 'failed'
                        ? 'Ошибка'
                        : task.opencodeStatus === 'cancelled'
                          ? 'Отменено'
                          : task.opencodeStatus}
                  </span>
                </div>
                <pre className="text-xs font-mono whitespace-pre-wrap text-slate-700 dark:text-slate-300 max-h-60 overflow-y-auto leading-relaxed">
                  {task.opencodeSummary}
                </pre>
                <div className="flex items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <input
                    type="text"
                    value={followUpText}
                    onChange={(e) => setFollowUpText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && followUpText.trim() && !isDispatchingOpenCode) {
                        e.preventDefault();
                        const cmd = followUpText.trim();
                        setFollowUpText('');
                        void onFollowUpOpenCode(task, cmd);
                      }
                    }}
                    placeholder="Уточнить или дополнить команду для OpenCode..."
                    className="flex-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-1.5"
                  />
                  <button
                    type="button"
                    disabled={isDispatchingOpenCode || !followUpText.trim()}
                    onClick={() => {
                      const cmd = followUpText.trim();
                      setFollowUpText('');
                      void onFollowUpOpenCode(task, cmd);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Send className="w-3 h-3" />
                    Отправить
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Закрыть
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {saving ? 'Сохранение...' : 'Сохранить изменения'}
          </button>
        </div>
      </div>
    </div>
  );
};
