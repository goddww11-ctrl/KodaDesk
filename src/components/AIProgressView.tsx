import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import type { OpenCodeConfig, ProgressReport, Project, TaskItem } from '../types';
import {
  HEALTH_LABELS,
  HEALTH_TEXT_COLORS,
  STATUS_COLUMNS,
} from '../constants/labels';
import { analyzeProjectProgress } from '../services/aiService';

interface AIProgressViewProps {
  project: Project;
  tasks: TaskItem[];
  reports: ProgressReport[];
  openCodeConfig: OpenCodeConfig;
  onSaveReport: (
    report: Omit<ProgressReport, 'id' | 'projectId' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
}

export const AIProgressView: React.FC<AIProgressViewProps> = ({
  project,
  tasks,
  reports,
  openCodeConfig,
  onSaveReport,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalTasks = tasks.length;
  const doneTasks = tasks.filter((t) => t.status === 'done').length;
  const inProgressTasks = tasks.filter(
    (t) => t.status === 'in_progress' || t.status === 'in_review',
  ).length;
  const openCodeTasks = tasks.filter((t) => t.opencodeStatus === 'completed').length;

  const totalSp = tasks.reduce((acc, t) => acc + (t.storyPoints || 0), 0);
  const doneSp = tasks
    .filter((t) => t.status === 'done')
    .reduce((acc, t) => acc + (t.storyPoints || 0), 0);
  const completionPct =
    totalSp > 0
      ? Math.round((doneSp / totalSp) * 100)
      : totalTasks > 0
        ? Math.round((doneTasks / totalTasks) * 100)
        : 0;

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      const result = await analyzeProjectProgress({
        projectName: project.name,
        sprintName: project.activeSprintName,
        tasks,
        config: openCodeConfig,
      });
      await onSaveReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка AI-анализа.');
    } finally {
      setAnalyzing(false);
    }
  };

  const latestReport = reports[0] || null;

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            AI-мониторинг прогресса · {project.activeSprintName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Автоматический аудит загрузки, узких мест и прогноза закрытия задач на основе реального состояния доски.
          </p>
        </div>

        <button
          type="button"
          disabled={analyzing || tasks.length === 0}
          onClick={() => void handleAnalyze()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          {analyzing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Bot className="w-4 h-4" />
          )}
          {analyzing ? 'Анализируем задачи...' : 'Запустить AI-анализ прогресса'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Real-time Metric Strip (Tabular Figures) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Готовность по Story Points</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {completionPct}%
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {doneSp} из {totalSp} SP
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Закрыто задач</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {doneTasks} / {totalTasks}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            В работе и ревью: {inProgressTasks}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Обработано OpenCode</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {openCodeTasks}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Агентных планов готово
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Статус спринта (AI)</div>
          <div
            className={`mt-1.5 text-2xl font-semibold ${
              latestReport
                ? HEALTH_TEXT_COLORS[latestReport.health]
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {latestReport ? HEALTH_LABELS[latestReport.health] : 'Нет отчёта'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
            {latestReport ? latestReport.providerUsed : 'Нажмите «Запустить AI-анализ»'}
          </div>
        </div>
      </div>

      {/* Stage Distribution Bar */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span className="font-medium text-slate-900 dark:text-slate-100">
            Распределение задач по этапам
          </span>
          <span className="font-mono tabular-nums">{totalTasks} всего</span>
        </div>
        <div className="grid grid-cols-5 gap-3">
          {STATUS_COLUMNS.map((col) => {
            const count = tasks.filter((t) => t.status === col.id).length;
            const pct = totalTasks > 0 ? Math.round((count / totalTasks) * 100) : 0;
            return (
              <div key={col.id} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400 truncate">{col.label}</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {count}
                  </span>
                </div>
                <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${
                      col.id === 'done'
                        ? 'bg-emerald-600'
                        : col.id === 'in_review'
                          ? 'bg-amber-500'
                          : col.id === 'in_progress'
                            ? 'bg-blue-600'
                            : 'bg-slate-400 dark:bg-slate-600'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Latest AI Report */}
      {latestReport ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-2">
              {latestReport.health === 'on_track' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              ) : latestReport.health === 'at_risk' ? (
                <AlertTriangle className="w-5 h-5 text-amber-600" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-red-600" />
              )}
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Последний AI-отчёт · {HEALTH_LABELS[latestReport.health]}
              </h3>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {latestReport.providerUsed} · {latestReport.completionRate}% SP
            </span>
          </div>

          <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {latestReport.summary}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Выявленные узкие места
              </h4>
              {latestReport.bottlenecks.length === 0 ? (
                <p className="text-xs text-slate-500">Критических узких мест не обнаружено.</p>
              ) : (
                <ul className="space-y-2">
                  {latestReport.bottlenecks.map((b, i) => (
                    <li
                      key={i}
                      className="text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Рекомендации по ускорению
              </h4>
              {latestReport.recommendations.length === 0 ? (
                <p className="text-xs text-slate-500">Рекомендации отсутствуют.</p>
              ) : (
                <ul className="space-y-2">
                  {latestReport.recommendations.map((rec, i) => (
                    <li
                      key={i}
                      className="text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2"
                    >
                      <Activity className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
          <Cpu className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            История AI-отчётов пока пуста
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Запустите первый анализ, чтобы AI оценил скорость выполнения спринта, нашёл зависшие задачи и сохранил отчёт в историю проекта.
          </p>
        </div>
      )}

      {/* Historical Reports */}
      {reports.length > 1 && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100">
            Предыдущие снимки прогресса ({reports.length - 1})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {reports.slice(1).map((rep) => (
              <div key={rep.id} className="px-5 py-3.5 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={`font-semibold ${HEALTH_TEXT_COLORS[rep.health]}`}>
                      {HEALTH_LABELS[rep.health]}
                    </span>
                    <span aria-hidden="true" className="text-slate-400">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {rep.completionRate}% SP
                    </span>
                    <span aria-hidden="true" className="text-slate-400">
                      ·
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">{rep.providerUsed}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{rep.summary}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
