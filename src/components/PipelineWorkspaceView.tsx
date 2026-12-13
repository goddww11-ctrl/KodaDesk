import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  CheckSquare,
  FlaskConical,
  GitBranch,
  Lightbulb,
  Loader2,
  Plus,
  Save,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  GeneratedTaskDraft,
  OpenCodeConfig,
  PipelineFeedbackVerdict,
  PipelineIdeaItem,
  PipelineMode,
  PipelineRunRecord,
  PipelineSolutionVariant,
  PipelineTestCheckItem,
  Project,
  TaskItem,
  TaskPriority,
  TaskStatus,
} from '../types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../constants/labels';
import {
  analyzePipelineFeedback,
  generatePipelineIdeas,
  generatePipelineSolutions,
} from '../services/aiService';

interface PipelineWorkspaceViewProps {
  project: Project;
  tasks: TaskItem[];
  runs: PipelineRunRecord[];
  openCodeConfig: OpenCodeConfig;
  requestedMode: PipelineMode;
  requestedTaskId: string | null;
  onModeChange: (mode: PipelineMode) => void;
  onSaveRun: (
    run: Omit<PipelineRunRecord, 'projectId' | 'ownerId' | 'createdAt' | 'updatedAt' | 'id'> & {
      id?: string;
    },
  ) => Promise<string>;
  onDeleteRun: (runId: string) => Promise<void>;
  onCreateTasks: (drafts: GeneratedTaskDraft[]) => Promise<void>;
  onSyncTaskFromPipeline: (
    task: TaskItem,
    patch: {
      status?: TaskStatus;
      progressPercent?: number;
      appendSubtasks?: string[];
      appendDescriptionNote?: string;
    },
  ) => Promise<void>;
}

const MODE_TABS: Array<{
  id: PipelineMode;
  step: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'ideas', step: '01', label: 'Идеи и задачи', icon: Lightbulb },
  { id: 'solutions', step: '02', label: 'Решения и варианты', icon: GitBranch },
  { id: 'feedback', step: '03', label: 'Фидбек и тестирование', icon: FlaskConical },
];

const RISK_TEXT: Record<'low' | 'medium' | 'high', { label: string; cls: string }> = {
  low: { label: 'Низкий риск', cls: 'text-emerald-600 dark:text-emerald-400' },
  medium: { label: 'Средний риск', cls: 'text-amber-600 dark:text-amber-400' },
  high: { label: 'Высокий риск', cls: 'text-red-600 dark:text-red-400' },
};

const VERDICT_OPTIONS: Array<{ value: PipelineFeedbackVerdict; label: string }> = [
  { value: 'pending', label: 'На проверке' },
  { value: 'approved', label: 'Одобрено · Готово' },
  { value: 'needs_revision', label: 'Нужна доработка' },
  { value: 'blocked', label: 'Заблокировано' },
];

export const PipelineWorkspaceView: React.FC<PipelineWorkspaceViewProps> = ({
  project,
  tasks,
  runs,
  openCodeConfig,
  requestedMode,
  requestedTaskId,
  onModeChange,
  onSaveRun,
  onDeleteRun,
  onCreateTasks,
  onSyncTaskFromPipeline,
}) => {
  const [activeRunId, setActiveRunId] = useState<string | undefined>(undefined);
  const [topic, setTopic] = useState('');
  const [constraints, setConstraints] = useState('');
  const [linkedTaskId, setLinkedTaskId] = useState('');
  const [ideas, setIdeas] = useState<PipelineIdeaItem[]>([]);
  const [selectedIdeaId, setSelectedIdeaId] = useState('');
  const [variants, setVariants] = useState<PipelineSolutionVariant[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [testChecklist, setTestChecklist] = useState<PipelineTestCheckItem[]>([]);
  const [newCheckText, setNewCheckText] = useState('');
  const [usefulnessRating, setUsefulnessRating] = useState<number>(0);
  const [verdict, setVerdict] = useState<PipelineFeedbackVerdict>('pending');
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [aiRefinementPlan, setAiRefinementPlan] = useState('');
  const [followUpTasks, setFollowUpTasks] = useState<GeneratedTaskDraft[]>([]);
  const [providerUsed, setProviderUsed] = useState('');

  const [loadingStep, setLoadingStep] = useState<PipelineMode | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const hydratedProjectRef = useRef<string>('');

  const linkedTask = useMemo(
    () => tasks.find((t) => t.id === linkedTaskId) || null,
    [tasks, linkedTaskId],
  );

  const selectedIdea = useMemo(
    () => ideas.find((i) => i.id === selectedIdeaId) || null,
    [ideas, selectedIdeaId],
  );

  const selectedVariant = useMemo(
    () => variants.find((v) => v.id === selectedVariantId) || null,
    [variants, selectedVariantId],
  );

  // Sync incoming task deep-link from TaskDrawer / Board
  useEffect(() => {
    if (!requestedTaskId) return;
    const found = tasks.find((t) => t.id === requestedTaskId);
    if (!found) return;
    setLinkedTaskId(found.id);
    if (!topic.trim() || linkedTaskId !== found.id) {
      setTopic(`${found.issueKey}: ${found.title}`);
      setConstraints(found.description || '');
    }
    if (testChecklist.length === 0 && found.subtasks.length > 0) {
      setTestChecklist(
        found.subtasks.map((s) => ({
          id: `chk_${s.id}`,
          title: s.title,
          passed: s.done,
        })),
      );
    }
  }, [requestedTaskId, tasks]);

  // Load initial saved run once per project switch if no active run or task deep-link
  useEffect(() => {
    if (hydratedProjectRef.current === project.id) return;
    if (runs.length > 0 && !activeRunId && !requestedTaskId && !loadingStep) {
      hydratedProjectRef.current = project.id;
      const latest = runs[0];
      hydrateFromRun(latest, false);
    }
  }, [project.id, runs, activeRunId, requestedTaskId, loadingStep]);

  function hydrateFromRun(run: PipelineRunRecord, syncMode = true) {
    setActiveRunId(run.id);
    setTopic(run.topic);
    setLinkedTaskId(run.linkedTaskId);
    setIdeas(run.ideas || []);
    setSelectedIdeaId(run.selectedIdeaId || '');
    setVariants(run.variants || []);
    setSelectedVariantId(run.selectedVariantId || '');
    setTestChecklist(run.testChecklist || []);
    setUsefulnessRating(run.usefulnessRating || 0);
    setVerdict(run.verdict || 'pending');
    setFeedbackNotes(run.feedbackNotes || '');
    setAiRefinementPlan(run.aiRefinementPlan || '');
    setProviderUsed(run.providerUsed || '');
    setFollowUpTasks([]);
    setNotice(null);
    if (syncMode) {
      onModeChange(run.activeMode || 'ideas');
    }
  }

  function resetNewRun() {
    setActiveRunId(undefined);
    setTopic('');
    setConstraints('');
    setLinkedTaskId('');
    setIdeas([]);
    setSelectedIdeaId('');
    setVariants([]);
    setSelectedVariantId('');
    setTestChecklist([]);
    setUsefulnessRating(0);
    setVerdict('pending');
    setFeedbackNotes('');
    setAiRefinementPlan('');
    setFollowUpTasks([]);
    setProviderUsed('');
    setNotice(null);
    onModeChange('ideas');
  }

  async function persistCurrentState(overrides?: {
    activeMode?: PipelineMode;
    ideas?: PipelineIdeaItem[];
    selectedIdeaId?: string;
    variants?: PipelineSolutionVariant[];
    selectedVariantId?: string;
    testChecklist?: PipelineTestCheckItem[];
    aiRefinementPlan?: string;
    providerUsed?: string;
  }): Promise<string> {
    const id = await onSaveRun({
      id: activeRunId,
      topic: topic.trim() || linkedTask?.title || 'Сессия AI-пайплайна',
      linkedTaskId: linkedTask?.id || '',
      linkedTaskKey: linkedTask?.issueKey || '',
      activeMode: overrides?.activeMode ?? requestedMode,
      selectedIdeaId: overrides?.selectedIdeaId ?? selectedIdeaId,
      selectedVariantId: overrides?.selectedVariantId ?? selectedVariantId,
      usefulnessRating,
      verdict,
      feedbackNotes,
      aiRefinementPlan: overrides?.aiRefinementPlan ?? aiRefinementPlan,
      providerUsed: overrides?.providerUsed ?? providerUsed,
      ideas: overrides?.ideas ?? ideas,
      variants: overrides?.variants ?? variants,
      testChecklist: overrides?.testChecklist ?? testChecklist,
    });
    setActiveRunId(id);
    return id;
  }

  const cancelActiveGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoadingStep(null);
  };

  const handleGenerateIdeas = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || loadingStep !== null) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingStep('ideas');
    setNotice(null);
    try {
      const res = await generatePipelineIdeas({
        topic,
        constraints,
        projectName: project.name,
        existingTitles: tasks.map((t) => t.title),
        config: openCodeConfig,
        signal: controller.signal,
      });
      setIdeas(res.ideas);
      const firstId = res.ideas[0]?.id || '';
      setSelectedIdeaId(firstId);
      setProviderUsed(res.providerUsed);
      hydratedProjectRef.current = project.id;
      setNotice({
        type: 'info',
        text: `Сгенерировано идей и задач: ${res.ideas.length} (${res.providerUsed}).`,
      });
      void persistCurrentState({
        activeMode: 'ideas',
        ideas: res.ideas,
        selectedIdeaId: firstId,
        providerUsed: res.providerUsed,
      }).catch((saveErr) => {
        console.warn('Pipeline auto-save warning:', saveErr);
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка генерации идей.',
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoadingStep(null);
    }
  };

  const handleUpdateIdeaDraft = (
    ideaId: string,
    patch: Partial<GeneratedTaskDraft>,
  ) => {
    setIdeas((prev) =>
      prev.map((item) =>
        item.id === ideaId
          ? { ...item, taskDraft: { ...item.taskDraft, ...patch } }
          : item,
      ),
    );
  };

  const handleImportIdeaTask = async (idea: PipelineIdeaItem) => {
    setSaving(true);
    setNotice(null);
    try {
      await onCreateTasks([{ ...idea.taskDraft, selected: true }]);
      setNotice({
        type: 'info',
        text: `Задача «${idea.taskDraft.title}» добавлена в бэклог/доску проекта.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Не удалось создать задачу.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleMoveIdeaToSolutions = async (idea: PipelineIdeaItem) => {
    setSelectedIdeaId(idea.id);
    if (!topic.trim()) setTopic(idea.title);
    onModeChange('solutions');
    await handleGenerateSolutionsFor(idea.title, idea.problem, idea.id);
  };

  async function handleGenerateSolutionsFor(
    ideaTitle: string,
    problemStatement: string,
    overrideIdeaId?: string,
  ) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingStep('solutions');
    setNotice(null);
    try {
      const res = await generatePipelineSolutions({
        topic: topic || linkedTask?.title || ideaTitle,
        ideaTitle,
        problemStatement,
        projectName: project.name,
        config: openCodeConfig,
        signal: controller.signal,
      });
      setVariants(res.variants);
      const defaultVar = res.variants[1] || res.variants[0];
      const nextVarId = defaultVar?.id || '';
      setSelectedVariantId(nextVarId);
      setProviderUsed(res.providerUsed);

      const nextChecklist = defaultVar
        ? defaultVar.testChecklist.map((t, i) => ({
            id: `chk_${Date.now()}_${i}`,
            title: t,
            passed: false,
          }))
        : testChecklist;
      if (defaultVar) {
        setTestChecklist(nextChecklist);
      }

      hydratedProjectRef.current = project.id;
      setNotice({
        type: 'info',
        text: `Подготовлено вариантов решения: ${res.variants.length}. Сравните плюсы, риски и выберите лучший.`,
      });
      void persistCurrentState({
        activeMode: 'solutions',
        selectedIdeaId: overrideIdeaId ?? selectedIdeaId,
        variants: res.variants,
        selectedVariantId: nextVarId,
        testChecklist: nextChecklist,
        providerUsed: res.providerUsed,
      }).catch((saveErr) => {
        console.warn('Pipeline auto-save warning:', saveErr);
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка генерации вариантов решения.',
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoadingStep(null);
    }
  }

  const handleSelectVariant = (variant: PipelineSolutionVariant) => {
    setSelectedVariantId(variant.id);
    setTestChecklist(
      variant.testChecklist.map((t, i) => ({
        id: `chk_${variant.id}_${i}`,
        title: t,
        passed: false,
      })),
    );
  };

  const handleApplyVariantToTask = async () => {
    if (!linkedTask || !selectedVariant) return;
    setSaving(true);
    setNotice(null);
    try {
      const note = [
        `Выбранное решение (${selectedVariant.label}): ${selectedVariant.approach}`,
        ...selectedVariant.architectureSteps.map((s, i) => `${i + 1}. ${s}`),
      ].join('\n');
      await onSyncTaskFromPipeline(linkedTask, {
        status: linkedTask.status === 'backlog' || linkedTask.status === 'todo' ? 'in_progress' : undefined,
        progressPercent: Math.max(linkedTask.progressPercent, 50),
        appendSubtasks: selectedVariant.architectureSteps,
        appendDescriptionNote: note,
      });
      setNotice({
        type: 'info',
        text: `План решения «${selectedVariant.label}» записан в задачу ${linkedTask.issueKey}.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка обновления задачи.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAnalyzeFeedback = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingStep('feedback');
    setNotice(null);
    try {
      const res = await analyzePipelineFeedback({
        topic: topic || linkedTask?.title || 'Решение',
        variantLabel: selectedVariant?.label || '',
        variantApproach: selectedVariant?.approach || '',
        testChecklist,
        usefulnessRating,
        verdict,
        feedbackNotes,
        config: openCodeConfig,
        signal: controller.signal,
      });
      setAiRefinementPlan(res.refinementPlan);
      setFollowUpTasks(res.followUpTasks);
      setProviderUsed(res.providerUsed);
      setNotice({
        type: 'info',
        text: `Анализ обратной связи выполнен (${res.providerUsed}).`,
      });
      void persistCurrentState({
        activeMode: 'feedback',
        aiRefinementPlan: res.refinementPlan,
        providerUsed: res.providerUsed,
      }).catch((saveErr) => {
        console.warn('Pipeline auto-save warning:', saveErr);
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка анализа фидбека.',
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoadingStep(null);
    }
  };

  const handleFinalizeFeedback = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await persistCurrentState({ activeMode: 'feedback' });
      if (linkedTask) {
        const nextStatus: TaskStatus =
          verdict === 'approved'
            ? 'done'
            : verdict === 'needs_revision'
              ? 'in_progress'
              : linkedTask.status;
        const passedCount = testChecklist.filter((c) => c.passed).length;
        const nextProgress =
          verdict === 'approved'
            ? 100
            : testChecklist.length > 0
              ? Math.round((passedCount / testChecklist.length) * 100)
              : linkedTask.progressPercent;

        const feedbackSummary = [
          `Итог тестирования: ${VERDICT_OPTIONS.find((v) => v.value === verdict)?.label || verdict}`,
          usefulnessRating > 0 ? `Оценка полезности: ${usefulnessRating}/5` : '',
          feedbackNotes ? `Фидбек: ${feedbackNotes}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        await onSyncTaskFromPipeline(linkedTask, {
          status: nextStatus,
          progressPercent: nextProgress,
          appendDescriptionNote: feedbackSummary,
        });
        setNotice({
          type: 'info',
          text: `Результат сохранён, задача ${linkedTask.issueKey} обновлена → «${STATUS_LABELS[nextStatus]}».`,
        });
      } else {
        setNotice({
          type: 'info',
          text: 'Результаты тестирования и оценка полезности сохранены в историю пайплайна.',
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка сохранения результата.',
      });
    } finally {
      setSaving(false);
    }
  };

  const passedTestsCount = testChecklist.filter((c) => c.passed).length;

  return (
    <div className="space-y-6">
      {/* Unified Mode Switcher & Pipeline Context Bar (KOD-5 / KOD-9) */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Segmented 3-Mode Switcher */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {MODE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = requestedMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onModeChange(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span className="font-mono tabular-nums text-slate-400">{tab.step}</span>
                  <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-blue-600 dark:text-blue-400' : ''}`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Pipeline Session Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {runs.length > 0 && (
              <select
                value={activeRunId || ''}
                onChange={(e) => {
                  const found = runs.find((r) => r.id === e.target.value);
                  if (found) hydrateFromRun(found, true);
                }}
                className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-3 py-2 max-w-[240px]"
              >
                <option value="">Текущая сессия</option>
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.linkedTaskKey ? `${r.linkedTaskKey} · ` : ''}
                    {r.topic.slice(0, 40)}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={resetNewRun}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Новый цикл
            </button>

            <button
              type="button"
              disabled={saving || (!topic.trim() && !linkedTask)}
              onClick={() => void persistCurrentState().then(() => setNotice({ type: 'info', text: 'Сессия пайплайна сохранена.' }))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              Сохранить сессию
            </button>
          </div>
        </div>

        {/* Cross-cutting Context Strip: Linked Task + Pipeline Progress */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-slate-500 dark:text-slate-400">Связанная задача:</label>
            <select
              value={linkedTaskId}
              onChange={(e) => {
                const nextId = e.target.value;
                setLinkedTaskId(nextId);
                const found = tasks.find((t) => t.id === nextId);
                if (found && !topic.trim()) {
                  setTopic(`${found.issueKey}: ${found.title}`);
                  setConstraints(found.description || '');
                }
              }}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-1.5 max-w-md"
            >
              <option value="">Без привязки к задаче (свободная тема)</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.issueKey} · {t.title} ({STATUS_LABELS[t.status]})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>Идей: {ideas.length}</span>
            <span aria-hidden="true">·</span>
            <span>Вариантов: {variants.length}</span>
            <span aria-hidden="true">·</span>
            <span>
              Тесты: {passedTestsCount}/{testChecklist.length}
            </span>
            {activeRunId && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    void onDeleteRun(activeRunId);
                    resetNewRun();
                  }}
                  className="text-slate-400 hover:text-red-500 inline-flex items-center gap-1 font-sans"
                  title="Удалить сохранённую сессию"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Удалить
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            notice.type === 'error'
              ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              : 'border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-blue-800 dark:text-blue-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* MODE 1: IDEAS & INITIAL TASKS (KOD-6) */}
      {requestedMode === 'ideas' && (
        <div className="space-y-6">
          <form
            onSubmit={handleGenerateIdeas}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Режим 1. Генерация идей и первичных задач
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Сформулируйте продуктовую проблему или цель — AI предложит несколько подходов и сразу подготовит редактируемые задачи для доски.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Проблема, гипотеза или цель
                </label>
                <textarea
                  rows={3}
                  required
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Например: Ускорить онбординг новых команд в KodaDesk и автоматизировать оценку спринта..."
                  className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Ограничения, аудитория или стек (необязательно)
                </label>
                <textarea
                  rows={3}
                  value={constraints}
                  onChange={(e) => setConstraints(e.target.value)}
                  placeholder="Например: Срок 1 спринт, без новых внешних сервисов, приоритет — простота UX..."
                  className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="submit"
                disabled={loadingStep !== null || !topic.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {loadingStep === 'ideas' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Bot className="w-3.5 h-3.5" />
                )}
                {loadingStep === 'ideas' ? 'Генерация идей...' : 'Сгенерировать идеи и задачи'}
              </button>
              {loadingStep === 'ideas' && (
                <button
                  type="button"
                  onClick={cancelActiveGeneration}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Отменить
                </button>
              )}
            </div>
          </form>

          {ideas.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Идеи для текущей сессии ещё не созданы
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Опишите цель выше и запустите генерацию — вы сможете отредактировать первичные задачи, добавить их на доску или сразу сравнить варианты реализации.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {ideas.map((idea, index) => {
                const isSelected = selectedIdeaId === idea.id;
                return (
                  <div
                    key={idea.id}
                    className={`bg-white dark:bg-[#111827] rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                      isSelected
                        ? 'border-blue-600'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">
                          Идея {String(index + 1).padStart(2, '0')}
                        </span>
                        <span>{PRIORITY_LABELS[idea.taskDraft.priority]}</span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {idea.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {idea.problem}
                      </p>
                      <div className="text-xs text-emerald-700 dark:text-emerald-400">
                        Ценность: {idea.valueProposition}
                      </div>

                      {/* Inline Editable Initial Task Draft */}
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Первичная задача (можно редактировать)
                        </div>
                        <input
                          type="text"
                          value={idea.taskDraft.title}
                          onChange={(e) =>
                            handleUpdateIdeaDraft(idea.id, { title: e.target.value })
                          }
                          className="w-full text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-2.5 py-2"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={idea.taskDraft.priority}
                            onChange={(e) =>
                              handleUpdateIdeaDraft(idea.id, {
                                priority: e.target.value as TaskPriority,
                              })
                            }
                            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-2 py-1.5"
                          >
                            <option value="critical">Критический</option>
                            <option value="high">Высокий</option>
                            <option value="medium">Средний</option>
                            <option value="low">Низкий</option>
                          </select>
                          <input
                            type="number"
                            min={1}
                            max={21}
                            value={idea.taskDraft.storyPoints}
                            onChange={(e) =>
                              handleUpdateIdeaDraft(idea.id, {
                                storyPoints: Number(e.target.value) || 3,
                              })
                            }
                            className="text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-2.5 py-1.5"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleImportIdeaTask(idea)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Добавить на доску
                      </button>
                      <button
                        type="button"
                        disabled={loadingStep !== null}
                        onClick={() => void handleMoveIdeaToSolutions(idea)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        В решения и варианты
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODE 2: SOLUTIONS & VARIANT COMPARISON (KOD-7) */}
      {requestedMode === 'solutions' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Режим 2. Создание решений и сравнение вариантов
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Сравните 3 архитектурных подхода (MVP, сбалансированный, масштабируемый), оцените плюсы и риски и зафиксируйте итоговый вариант.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingStep !== null || (!topic.trim() && !selectedIdea && !linkedTask)}
                onClick={() =>
                  void handleGenerateSolutionsFor(
                    selectedIdea?.title || linkedTask?.title || topic,
                    selectedIdea?.problem || linkedTask?.description || constraints,
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {loadingStep === 'solutions' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <GitBranch className="w-3.5 h-3.5" />
                )}
                {loadingStep === 'solutions'
                  ? 'Сравниваем варианты...'
                  : variants.length > 0
                    ? 'Перегенерировать варианты'
                    : 'Сравнить 3 варианта решения'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Целевая задача или идея
                </label>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Выберите задачу сверху или опишите что проектируем..."
                  className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Контекст / требования к решению
                </label>
                <input
                  type="text"
                  value={constraints}
                  onChange={(e) => setConstraints(e.target.value)}
                  placeholder="Ограничения по срокам, API, БД или интерфейсу..."
                  className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2"
                />
              </div>
            </div>
          </div>

          {variants.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Варианты реализации ещё не сформированы
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Выберите задачу вверху или укажите тему и нажмите «Сравнить 3 варианта решения».
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
                {variants.map((variant) => {
                  const isChosen = selectedVariantId === variant.id;
                  const riskInfo = RISK_TEXT[variant.riskLevel] || RISK_TEXT.low;
                  return (
                    <div
                      key={variant.id}
                      className={`bg-white dark:bg-[#111827] rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                        isChosen
                          ? 'border-blue-600'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={`font-medium ${riskInfo.cls}`}>{riskInfo.label}</span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {variant.effortLabel}
                          </span>
                        </div>

                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {variant.label}
                          </h3>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                            {variant.approach}
                          </p>
                        </div>

                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            Шаги реализации
                          </div>
                          <ol className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-decimal list-inside">
                            {variant.architectureSteps.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        </div>

                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 gap-3 text-xs">
                          <div>
                            <div className="font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                              Преимущества
                            </div>
                            <ul className="space-y-1 text-slate-600 dark:text-slate-400 list-disc list-inside">
                              {variant.pros.map((p, i) => (
                                <li key={i}>{p}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <div className="font-medium text-amber-700 dark:text-amber-400 mb-1">
                              Компромиссы и риски
                            </div>
                            <ul className="space-y-1 text-slate-600 dark:text-slate-400 list-disc list-inside">
                              {variant.cons.map((c, i) => (
                                <li key={i}>{c}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSelectVariant(variant)}
                        className={`w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors ${
                          isChosen
                            ? 'bg-blue-600 text-white'
                            : 'border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isChosen && <Check className="w-3.5 h-3.5" />}
                        {isChosen ? 'Выбранный вариант' : 'Выбрать этот вариант'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {selectedVariant && (
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    Выбран: <span className="font-semibold text-slate-900 dark:text-slate-100">{selectedVariant.label}</span>
                    {linkedTask && ` · Задача ${linkedTask.issueKey}`}
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {linkedTask && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleApplyVariantToTask()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        Записать план в {linkedTask.issueKey}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void persistCurrentState({ activeMode: 'feedback' });
                        onModeChange('feedback');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      Перейти к тестированию и фидбеку
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* MODE 3: FEEDBACK, TESTING & USEFULNESS EVALUATION (KOD-8) */}
      {requestedMode === 'feedback' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: QA Verification Checklist */}
          <div className="lg:col-span-6 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Режим 3. Тестирование и чек-лист проверки
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Отмечайте пройденные сценарии приёмки перед закрытием задачи.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {passedTestsCount}/{testChecklist.length}
              </span>
            </div>

            <div className="space-y-2">
              {testChecklist.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  Чек-лист проверок пуст. Выберите вариант решения на шаге 02 или добавьте сценарий проверки вручную.
                </div>
              ) : (
                testChecklist.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setTestChecklist((prev) =>
                          prev.map((c) =>
                            c.id === item.id ? { ...c, passed: !c.passed } : c,
                          ),
                        )
                      }
                      className="flex items-center gap-2.5 text-left flex-1 min-w-0"
                    >
                      {item.passed ? (
                        <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span
                        className={`text-xs ${
                          item.passed
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {item.title}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTestChecklist((prev) => prev.filter((c) => c.id !== item.id))
                      }
                      className="text-xs text-slate-400 hover:text-red-500 px-1"
                    >
                      Удалить
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newCheckText}
                onChange={(e) => setNewCheckText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newCheckText.trim()) {
                    e.preventDefault();
                    setTestChecklist((prev) => [
                      ...prev,
                      { id: `chk_${Date.now()}`, title: newCheckText.trim(), passed: false },
                    ]);
                    setNewCheckText('');
                  }
                }}
                placeholder="Добавить тест-кейс или критерий приёмки..."
                className="flex-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newCheckText.trim()) return;
                  setTestChecklist((prev) => [
                    ...prev,
                    { id: `chk_${Date.now()}`, title: newCheckText.trim(), passed: false },
                  ]);
                  setNewCheckText('');
                }}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить
              </button>
            </div>
          </div>

          {/* Right: Usefulness Rating, Verdict & AI Refinement */}
          <div className="lg:col-span-6 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Обратная связь и оценка полезности
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Оцените качество результата и при необходимости получите от AI план доработок.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-400">
                  Оценка полезности результата
                </span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {usefulnessRating}/5
                </span>
              </div>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setUsefulnessRating(star)}
                    className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                      usefulnessRating >= star
                        ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" />
                    {star}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Итоговый вердикт
              </label>
              <select
                value={verdict}
                onChange={(e) => setVerdict(e.target.value as PipelineFeedbackVerdict)}
                className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2.5"
              >
                {VERDICT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Комментарии, найденные баги или предложения
              </label>
              <textarea
                rows={4}
                value={feedbackNotes}
                onChange={(e) => setFeedbackNotes(e.target.value)}
                placeholder="Что сработало хорошо, какие кейсы упали, что стоит улучшить в следующей итерации..."
                className="w-full text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={loadingStep !== null}
                onClick={() => void handleAnalyzeFeedback()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                {loadingStep === 'feedback' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                ) : (
                  <Bot className="w-3.5 h-3.5 text-blue-500" />
                )}
                {loadingStep === 'feedback' ? 'Анализируем...' : 'AI-анализ фидбека'}
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleFinalizeFeedback()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {linkedTask
                  ? `Зафиксировать и обновить ${linkedTask.issueKey}`
                  : 'Зафиксировать результат'}
              </button>
            </div>

            {aiRefinementPlan && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  План доработки и рекомендации ({providerUsed})
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {aiRefinementPlan}
                </p>

                {followUpTasks.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Задачи на доработку ({followUpTasks.length})
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void onCreateTasks(followUpTasks).then(() => {
                            setNotice({
                              type: 'info',
                              text: `Добавлено задач на доработку: ${followUpTasks.length}.`,
                            });
                            setFollowUpTasks([]);
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Добавить все на доску
                      </button>
                    </div>
                    <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                      {followUpTasks.map((ft, idx) => (
                        <li
                          key={idx}
                          className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800"
                        >
                          <span className="font-medium">{ft.title}</span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {' '}
                            · {PRIORITY_LABELS[ft.priority]} · {ft.storyPoints} SP
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
