import React, { useState } from 'react';
import { Bot, CheckSquare, Loader2, Square, X } from 'lucide-react';
import type { GeneratedTaskDraft, OpenCodeConfig, Project, TaskItem } from '../types';
import { PRIORITY_LABELS, PRIORITY_TEXT_COLORS, TYPE_LABELS } from '../constants/labels';
import { generateTasksFromGoal } from '../services/aiService';

interface AITaskGeneratorModalProps {
  open: boolean;
  project: Project;
  existingTasks: TaskItem[];
  openCodeConfig: OpenCodeConfig;
  onClose: () => void;
  onImportTasks: (drafts: GeneratedTaskDraft[]) => Promise<void>;
}

const EXAMPLE_GOALS = [
  'Реализовать OAuth2 авторизацию через GitHub, управление ролями и аудит-лог действий',
  'Оптимизировать время сборки фронтенда, настроить кеширование API и мониторинг ошибок',
  'Создать модуль экспорта отчётов спринта в PDF/CSV и уведомления о блокерах',
];

export const AITaskGeneratorModal: React.FC<AITaskGeneratorModalProps> = ({
  open,
  project,
  existingTasks,
  openCodeConfig,
  onClose,
  onImportTasks,
}) => {
  const [goal, setGoal] = useState('');
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<GeneratedTaskDraft[]>([]);
  const [providerUsed, setProviderUsed] = useState('');

  if (!open) return null;

  const handleGenerate = async () => {
    if (!goal.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const result = await generateTasksFromGoal({
        goal,
        projectName: project.name,
        projectKey: project.key,
        sprintName: project.activeSprintName,
        existingTitles: existingTasks.map((t) => t.title),
        config: openCodeConfig,
      });
      setDrafts(result.tasks);
      setProviderUsed(result.providerUsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сгенерировать задачи.');
    } finally {
      setLoading(false);
    }
  };

  const toggleDraft = (index: number) => {
    setDrafts((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, selected: !item.selected } : item)),
    );
  };

  const updateDraft = (index: number, patch: Partial<GeneratedTaskDraft>) => {
    setDrafts((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const handleImport = async () => {
    const selected = drafts.filter((d) => d.selected);
    if (selected.length === 0) return;
    setImporting(true);
    try {
      await onImportTasks(selected);
      setDrafts([]);
      setGoal('');
      onClose();
    } finally {
      setImporting(false);
    }
  };

  const selectedCount = drafts.filter((d) => d.selected).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Bot className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              AI-генератор задач для проекта {project.key}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Активный движок:{' '}
              {openCodeConfig.mode === 'builtin_gemini'
                ? 'Встроенный AI (Gemini 4 Hydrogen)'
                : `OpenCode · ${openCodeConfig.providerId}/${openCodeConfig.modelId}`}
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

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Опишите фичу, техническое задание или заметки со встречи
            </label>
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Например: Добавить интеграцию webhook-уведомлений, ретраи доставки и журнал событий..."
              className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">Примеры:</span>
              {EXAMPLE_GOALS.map((ex, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setGoal(ex)}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline text-left"
                >
                  {ex.slice(0, 48)}...
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            {error ? (
              <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                AI автоматически подберёт приоритеты, Story Points и чек-листы. Поля можно отредактировать до импорта.
              </span>
            )}
            <button
              type="button"
              disabled={loading || !goal.trim()}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {loading ? 'Декомпозиция...' : 'Сгенерировать задачи'}
            </button>
          </div>

          {/* Preview & Inline Edit List */}
          {drafts.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Сформировано задач: {drafts.length} · Источник: {providerUsed}
                </span>
                <span className="font-mono tabular-nums">Выбрано: {selectedCount}</span>
              </div>

              <div className="space-y-2.5">
                {drafts.map((item, index) => (
                  <div
                    key={index}
                    className={`rounded-lg border p-3.5 transition-colors ${
                      item.selected
                        ? 'border-blue-500/70 bg-blue-50/20 dark:bg-blue-950/20'
                        : 'border-slate-200 dark:border-slate-800 opacity-60'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleDraft(index)}
                        className="mt-1 shrink-0"
                        title={item.selected ? 'Снять выбор' : 'Выбрать для импорта'}
                      >
                        {item.selected ? (
                          <CheckSquare className="w-4 h-4 text-blue-600" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => updateDraft(index, { title: e.target.value })}
                            className="flex-1 min-w-[200px] text-sm font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-1"
                          />
                          <select
                            value={item.type}
                            onChange={(e) =>
                              updateDraft(index, { type: e.target.value as GeneratedTaskDraft['type'] })
                            }
                            className="text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 px-2 py-1"
                          >
                            <option value="feature">{TYPE_LABELS.feature}</option>
                            <option value="bug">{TYPE_LABELS.bug}</option>
                            <option value="chore">{TYPE_LABELS.chore}</option>
                            <option value="research">{TYPE_LABELS.research}</option>
                          </select>
                          <select
                            value={item.priority}
                            onChange={(e) =>
                              updateDraft(index, {
                                priority: e.target.value as GeneratedTaskDraft['priority'],
                              })
                            }
                            className={`text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 ${PRIORITY_TEXT_COLORS[item.priority]}`}
                          >
                            <option value="critical">{PRIORITY_LABELS.critical}</option>
                            <option value="high">{PRIORITY_LABELS.high}</option>
                            <option value="medium">{PRIORITY_LABELS.medium}</option>
                            <option value="low">{PRIORITY_LABELS.low}</option>
                          </select>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={item.storyPoints}
                              onChange={(e) =>
                                updateDraft(index, { storyPoints: Number(e.target.value) || 0 })
                              }
                              className="w-14 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2 py-1 text-right"
                            />
                            <span className="text-xs font-mono text-slate-500">SP</span>
                          </div>
                        </div>
                        <textarea
                          rows={2}
                          value={item.description}
                          onChange={(e) => updateDraft(index, { description: e.target.value })}
                          className="w-full text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 px-2.5 py-1.5"
                        />
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          {item.subtasks.length > 0 && (
                            <span>Подзадач: {item.subtasks.length}</span>
                          )}
                          {item.tags.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{item.tags.join(', ')}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={importing || selectedCount === 0}
            onClick={() => void handleImport()}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {importing ? 'Импорт...' : `Добавить в проект (${selectedCount})`}
          </button>
        </div>
      </div>
    </div>
  );
};
