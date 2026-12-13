import React, { useEffect, useState } from 'react';
import { Bot, Cpu, FlaskConical, GitBranch, Kanban, Lightbulb, ListTodo, Plus, Search, X } from 'lucide-react';
import type { PipelineMode, TaskItem } from '../types';

export type WorkspaceTab = 'board' | 'backlog' | 'pipeline' | 'progress' | 'opencode';

interface CommandPaletteProps {
  open: boolean;
  tasks: TaskItem[];
  onClose: () => void;
  onSelectTask: (task: TaskItem) => void;
  onSwitchTab: (tab: WorkspaceTab) => void;
  onOpenPipelineMode: (mode: PipelineMode) => void;
  onOpenNewTask: () => void;
  onOpenAIGenerator: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  tasks,
  onClose,
  onSelectTask,
  onSwitchTab,
  onOpenPipelineMode,
  onOpenNewTask,
  onOpenAIGenerator,
}) => {
  const [queryText, setQueryText] = useState('');

  useEffect(() => {
    if (open) setQueryText('');
  }, [open]);

  if (!open) return null;

  const q = queryText.trim().toLowerCase();
  const matchedTasks = tasks
    .filter(
      (t) =>
        !q ||
        t.issueKey.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q)),
    )
    .slice(0, 8);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-slate-950/60 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Поиск по задачам, ключам (KOD-1) или переход к действию..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-2">
          <div className="px-2 pt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            Быстрые команды
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNewTask();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <Plus className="w-3.5 h-3.5 text-blue-500" />
              Создать задачу
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAIGenerator();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <Bot className="w-3.5 h-3.5 text-blue-500" />
              AI-генератор задач
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenPipelineMode('ideas');
                onClose();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
              Пайплайн: Идеи и задачи
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenPipelineMode('solutions');
                onClose();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <GitBranch className="w-3.5 h-3.5 text-blue-500" />
              Пайплайн: Решения
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenPipelineMode('feedback');
                onClose();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <FlaskConical className="w-3.5 h-3.5 text-emerald-500" />
              Пайплайн: Тесты и фидбек
            </button>
            <button
              type="button"
              onClick={() => {
                onSwitchTab('board');
                onClose();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <Kanban className="w-3.5 h-3.5 text-slate-500" />
              Открыть Канбан-доску
            </button>
            <button
              type="button"
              onClick={() => {
                onSwitchTab('opencode');
                onClose();
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left"
            >
              <Cpu className="w-3.5 h-3.5 text-slate-500" />
              Настройки OpenCode
            </button>
          </div>

          <div className="px-2 pt-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            Задачи ({matchedTasks.length})
          </div>
          {matchedTasks.length === 0 ? (
            <div className="px-3 py-4 text-xs text-slate-500 text-center">
              Ничего не найдено
            </div>
          ) : (
            <div className="space-y-0.5">
              {matchedTasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onSelectTask(t);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ListTodo className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                      {t.issueKey}
                    </span>
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {t.title}
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                    {t.progressPercent}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
