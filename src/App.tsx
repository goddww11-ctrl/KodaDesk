import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Cpu,
  FolderPlus,
  Kanban,
  Layers,
  ListTodo,
  LogOut,
  Moon,
  Play,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { auth, logOut, onAuthStateChanged, signInWithGoogle, type User } from './firebase';
import type {
  GeneratedTaskDraft,
  OpenCodeConfig,
  OpenCodeSessionRecord,
  PipelineMode,
  PipelineRunRecord,
  ProgressReport,
  Project,
  TaskItem,
  TaskStatus,
} from './types';
import {
  createProject,
  createTask,
  createTasksBatch,
  deletePipelineRun,
  deleteTask,
  ensureUserProfile,
  loadOpenCodeConfig,
  recordOpenCodeDispatchResult,
  saveOpenCodeConfig,
  savePipelineRun,
  saveProgressReport,
  seedStarterWorkspace,
  subscribeOpenCodeSessions,
  subscribePipelineRuns,
  subscribeProgressReports,
  subscribeProjects,
  subscribeTasks,
  updateTaskDetails,
  updateTaskStatus,
} from './services/firestoreService';
import {
  cancelOpenCodeDispatch,
  createOpenCodeIdempotencyKey,
  dispatchTaskToOpenCode,
  OpenCodeCancelledClientError,
  sendOpenCodeFollowUp,
} from './services/aiService';
import {
  exportProjectBackupJson,
  exportTasksToCsv,
  parseProjectBackupTasks,
} from './utils/projectExport';
import { STATUS_LABELS } from './constants/labels';
import { KanbanBoard } from './components/KanbanBoard';
import { BacklogView } from './components/BacklogView';
import { AIProgressView } from './components/AIProgressView';
import { OpenCodeProviderView } from './components/OpenCodeProviderView';
import { PipelineWorkspaceView } from './components/PipelineWorkspaceView';
import { TaskDrawer } from './components/TaskDrawer';
import { AITaskGeneratorModal } from './components/AITaskGeneratorModal';
import { CreateProjectModal } from './components/CreateProjectModal';
import { CreateTaskModal } from './components/CreateTaskModal';
import { CommandPalette, type WorkspaceTab } from './components/CommandPalette';
import { StudyAndExecuteModal } from './components/StudyAndExecuteModal';

const DEFAULT_OPENCODE_CONFIG: OpenCodeConfig = {
  ownerId: '',
  mode: 'builtin_gemini',
  serverUrl: 'http://localhost:4096',
  providerId: 'google',
  modelId: 'gemini-4-hydrogen',
  workspacePath: '',
  gitBranch: '',
  timeoutMs: 25000,
  autoSyncProgress: true,
};

const TAB_TITLES: Record<WorkspaceTab, string> = {
  board: 'Канбан-доска',
  backlog: 'Бэклог и Спринты',
  pipeline: 'AI-Пайплайн (3 режима)',
  progress: 'AI-Трекер прогресса',
  opencode: 'Провайдер OpenCode',
};

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('kodadesk_theme');
    return saved ? saved === 'dark' : true;
  });

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    return localStorage.getItem('kodadesk_active_project') || '';
  });

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [reports, setReports] = useState<ProgressReport[]>([]);
  const [openCodeSessions, setOpenCodeSessions] = useState<OpenCodeSessionRecord[]>([]);
  const [pipelineRuns, setPipelineRuns] = useState<PipelineRunRecord[]>([]);
  const [openCodeConfig, setOpenCodeConfig] = useState<OpenCodeConfig>(DEFAULT_OPENCODE_CONFIG);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('board');
  const [pipelineMode, setPipelineMode] = useState<PipelineMode>('ideas');
  const [pipelineTaskId, setPipelineTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const [showCreateProject, setShowCreateProject] = useState(false);
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [createTaskDefaultStatus, setCreateTaskDefaultStatus] = useState<TaskStatus>('todo');
  const [showAIGenerator, setShowAIGenerator] = useState(false);
  const [showStudyExecute, setShowStudyExecute] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);

  const [dispatchingTaskId, setDispatchingTaskId] = useState<string | null>(null);
  const dispatchControllersRef = useRef<
    Map<string, { controller: AbortController; idempotencyKey: string }>
  >(new Map());
  const [seedingStarter, setSeedingStarter] = useState(false);
  const [bannerNotice, setBannerNotice] = useState<{
    type: 'info' | 'error';
    text: string;
    retryTask?: { task: TaskItem; targetStatus?: TaskStatus };
  } | null>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('kodadesk_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('kodadesk_theme', 'light');
    }
  }, [darkMode]);

  // Global Cmd/Ctrl+K shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        await ensureUserProfile(nextUser);
        const cfg = await loadOpenCodeConfig(nextUser.uid);
        if (cfg) {
          setOpenCodeConfig(cfg);
        } else {
          setOpenCodeConfig({ ...DEFAULT_OPENCODE_CONFIG, ownerId: nextUser.uid });
        }
      } else {
        setProjects([]);
        setTasks([]);
        setReports([]);
        setOpenCodeSessions([]);
        setPipelineRuns([]);
        setProjectsLoaded(false);
      }
    });
    return unsub;
  }, []);

  // Projects subscription
  useEffect(() => {
    if (!authReady || !user) return;
    const unsub = subscribeProjects(user.uid, (list) => {
      setProjects(list);
      setProjectsLoaded(true);
      setActiveProjectId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0]?.id || '';
      });
    });
    return unsub;
  }, [authReady, user]);

  // Persist active project selection
  useEffect(() => {
    if (activeProjectId) {
      localStorage.setItem('kodadesk_active_project', activeProjectId);
    }
  }, [activeProjectId]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId],
  );
  const confirmedProjectId = activeProject?.id || '';

  // Active project data subscriptions
  useEffect(() => {
    if (!authReady || !user || !confirmedProjectId) {
      setTasks([]);
      setReports([]);
      setOpenCodeSessions([]);
      setPipelineRuns([]);
      return;
    }

    const unsubTasks = subscribeTasks(user.uid, confirmedProjectId, setTasks);
    const unsubReports = subscribeProgressReports(user.uid, confirmedProjectId, setReports);
    const unsubSessions = subscribeOpenCodeSessions(user.uid, confirmedProjectId, setOpenCodeSessions);
    const unsubPipeline = subscribePipelineRuns(user.uid, confirmedProjectId, setPipelineRuns);

    return () => {
      unsubTasks();
      unsubReports();
      unsubSessions();
      unsubPipeline();
    };
  }, [authReady, user, confirmedProjectId]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter(
      (t) =>
        t.issueKey.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.assigneeName.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [tasks, searchQuery]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) || null,
    [tasks, selectedTaskId],
  );

  const handleLogin = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Не удалось выполнить вход через Google.');
    }
  };

  const handleSeedStarter = async () => {
    if (!user) return;
    setSeedingStarter(true);
    try {
      const proj = await seedStarterWorkspace(
        user.uid,
        user.displayName || user.email || 'Инженер',
      );
      setActiveProjectId(proj.id);
    } finally {
      setSeedingStarter(false);
    }
  };

  const handleCancelOpenCode = (taskId: string) => {
    const active = dispatchControllersRef.current.get(taskId);
    if (!active) return;
    active.controller.abort(new OpenCodeCancelledClientError());
    void cancelOpenCodeDispatch(active.idempotencyKey);
  };

  const handleDispatchOpenCode = async (task: TaskItem, targetStatus?: TaskStatus) => {
    if (!user || !activeProject) return;
    if (dispatchControllersRef.current.has(task.id)) return;

    const controller = new AbortController();
    const idempotencyKey = createOpenCodeIdempotencyKey(task.id);
    dispatchControllersRef.current.set(task.id, { controller, idempotencyKey });
    setDispatchingTaskId(task.id);
    setBannerNotice(null);

    try {
      const result = await dispatchTaskToOpenCode({
        task,
        config: openCodeConfig,
        idempotencyKey,
        signal: controller.signal,
      });

      const promptSummary = `${task.issueKey}: ${task.title}`;
      const { nextStatus } = await recordOpenCodeDispatchResult(
        user.uid,
        activeProject.id,
        task,
        {
          externalSessionId: result.externalSessionId,
          providerId: openCodeConfig.providerId,
          modelId: openCodeConfig.modelId,
          prompt: promptSummary,
          output: result.output,
          status: result.status,
        },
        {
          targetStatus,
          autoAdvance: openCodeConfig.autoSyncProgress,
          completeSubtasks: targetStatus === 'done',
        },
      );

      setBannerNotice({
        type: 'info',
        text: `Задача ${task.issueKey} выполнена через ${result.providerLabel}. Статус обновлён → «${STATUS_LABELS[nextStatus]}».`,
      });
    } catch (err) {
      const isCancelled =
        err instanceof OpenCodeCancelledClientError || controller.signal.aborted;
      const errMessage = isCancelled
        ? 'Выполнение задачи в OpenCode отменено пользователем.'
        : err instanceof Error
          ? err.message
          : 'Не удалось отправить задачу в OpenCode.';

      try {
        await recordOpenCodeDispatchResult(user.uid, activeProject.id, task, {
          externalSessionId: task.opencodeSessionId || idempotencyKey,
          providerId: openCodeConfig.providerId,
          modelId: openCodeConfig.modelId,
          prompt: `${task.issueKey}: ${task.title}`,
          output: errMessage,
          status: isCancelled ? 'cancelled' : 'failed',
        });
      } catch {
        // Ignore secondary Firestore log failure
      }

      setBannerNotice({
        type: isCancelled ? 'info' : 'error',
        text: `${task.issueKey}: ${errMessage}`,
        retryTask: { task, targetStatus },
      });
    } finally {
      dispatchControllersRef.current.delete(task.id);
      setDispatchingTaskId((prev) => (prev === task.id ? null : prev));
    }
  };

  const triggerDownload = (filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    if (!activeProject) return;
    const csv = exportTasksToCsv(filteredTasks);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `${activeProject.key.toLowerCase()}-tasks-${dateStamp}.csv`,
      csv,
      'text/csv;charset=utf-8;',
    );
    setBannerNotice({
      type: 'info',
      text: `Экспортировано задач в CSV: ${filteredTasks.length}.`,
    });
  };

  const handleExportJson = () => {
    if (!activeProject) return;
    const json = exportProjectBackupJson({
      project: activeProject,
      tasks,
      reports,
      sessions: openCodeSessions,
      pipelineRuns,
    });
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `${activeProject.key.toLowerCase()}-backup-${dateStamp}.json`,
      json,
      'application/json;charset=utf-8;',
    );
    setBannerNotice({
      type: 'info',
      text: `Сохранён полный JSON-бэкап проекта ${activeProject.key} (${tasks.length} задач).`,
    });
  };

  const handleImportJson = async (rawJson: string) => {
    if (!user || !activeProject) return;
    try {
      const parsed = parseProjectBackupTasks(rawJson);
      let runningCounter = activeProject.taskCounter || 0;
      for (let i = 0; i < parsed.tasks.length; i += 15) {
        const chunk = parsed.tasks.slice(i, i + 15);
        await createTasksBatch(
          user.uid,
          { ...activeProject, taskCounter: runningCounter },
          chunk.map((t) => ({
            ...t,
            assigneeName: t.assigneeName || user.displayName || 'Команда',
          })),
        );
        runningCounter += chunk.length;
      }
      setBannerNotice({
        type: 'info',
        text: `Импортировано задач из JSON: ${parsed.tasks.length}${
          parsed.sourceProjectName ? ` (источник: ${parsed.sourceProjectName})` : ''
        }.`,
      });
    } catch (err) {
      setBannerNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Не удалось импортировать JSON-бэкап.',
      });
    }
  };

  // Loading auth gate
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F17]">
        <div className="text-sm text-slate-500 dark:text-slate-400">
          Загрузка рабочего пространства...
        </div>
      </div>
    );
  }

  // Sign-In Screen
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F17] px-6 py-12">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 font-display">
                KodaDesk
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-tight [text-wrap:balance]">
                Десктоп-трекер проектов с интеграцией OpenCode и AI
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Управляйте спринтами на Канбан-доске и в бэклоге, декомпозируйте эпики на задачи с помощью AI, отслеживайте узкие места прогресса и отправляйте задачи напрямую в агентные сессии OpenCode.
              </p>
            </div>

            <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              {authError && (
                <div className="text-xs text-red-600 dark:text-red-400">{authError}</div>
              )}
              <button
                type="button"
                onClick={() => void handleLogin()}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors"
              >
                Войти через Google
              </button>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Проекты, задачи, отчёты прогресса и настройки OpenCode синхронизируются в вашей личной облачной базе.
              </p>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col justify-between space-y-6">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ключевые возможности рабочего пространства
            </h2>
            <div className="space-y-5">
              <div className="space-y-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  01. Канбан-доска и плотный бэклог
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Перетаскивание задач между этапами, таблица спринтов с Story Points, подзадачами и палитрой команд ⌘K.
                </p>
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  02. Интеграция провайдера OpenCode
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Подключение локального `opencode serve` или шлюза OpenCode Zen для запуска задач на выполнение и сохранения журнала сессий.
                </p>
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  03. Автоматическое создание задач и AI-аудит прогресса
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Генерация готовых задач с чек-листами из описания фичи и регулярный анализ узких мест спринта.
                </p>
              </div>
            </div>
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Синхронизация Firestore</span>
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:underline"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {darkMode ? 'Светлая тема' : 'Тёмная тема'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen overflow-hidden flex bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Desktop Left Sidebar */}
      <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] flex flex-col justify-between">
        <div className="p-4 space-y-5 overflow-y-auto">
          {/* Brand */}
          <div className="flex items-center justify-between px-2">
            <span className="text-lg font-bold tracking-tight font-display text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
              KodaDesk
            </span>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              title="Переключить тему"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          {/* Project Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Проект
              </span>
              <button
                type="button"
                onClick={() => setShowCreateProject(true)}
                className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                <FolderPlus className="w-3 h-3" />
                Новый
              </button>
            </div>

            {projects.length > 0 ? (
              <select
                value={activeProjectId}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="w-full text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.key} · {p.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="text-xs text-slate-400 px-2 py-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Проекты не созданы
              </div>
            )}
          </div>

          {/* Navigation */}
          <nav className="space-y-1">
            {(
              [
                { id: 'board', label: 'Канбан-доска', icon: Kanban },
                { id: 'backlog', label: 'Бэклог и Спринты', icon: ListTodo },
                { id: 'pipeline', label: 'AI-Пайплайн (3 режима)', icon: Layers },
                { id: 'progress', label: 'AI-Трекер прогресса', icon: Activity },
                { id: 'opencode', label: 'Провайдер OpenCode', icon: Cpu },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <div key={item.id} className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                  {item.id === 'pipeline' && (
                    <div className="pl-6 space-y-0.5">
                      {(
                        [
                          { mode: 'ideas', label: '01. Идеи и задачи' },
                          { mode: 'solutions', label: '02. Решения и варианты' },
                          { mode: 'feedback', label: '03. Фидбек и тесты' },
                        ] as const
                      ).map((sub) => {
                        const subActive = activeTab === 'pipeline' && pipelineMode === sub.mode;
                        return (
                          <button
                            key={sub.mode}
                            type="button"
                            onClick={() => {
                              setPipelineMode(sub.mode);
                              setActiveTab('pipeline');
                            }}
                            className={`w-full text-left px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap truncate ${
                              subActive
                                ? 'text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-950/30 font-medium'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {sub.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Active AI Engine Summary */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-1">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              AI-провайдер
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
              {openCodeConfig.mode === 'builtin_gemini'
                ? 'Встроенный AI · Gemini 4'
                : `OpenCode · ${openCodeConfig.providerId}/${openCodeConfig.modelId}`}
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('opencode')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              Настроить провайдер
            </button>
          </div>
        </div>

        {/* User Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Профиль'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-semibold shrink-0">
                {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                {user.displayName || 'Инженер'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {user.email}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logOut()}
            title="Выйти"
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Bar Contract: Breadcrumb on left, Search + Primary actions on right */}
        <header className="h-16 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-6 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Проекты</span>
            <span aria-hidden="true" className="text-slate-400">
              /
            </span>
            <span className="font-medium text-slate-700 dark:text-slate-300 truncate max-w-[180px]">
              {activeProject ? activeProject.name : 'Новый проект'}
            </span>
            <span aria-hidden="true" className="text-slate-400">
              /
            </span>
            <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {TAB_TITLES[activeTab]}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="relative hidden md:block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Фильтр задач..."
                className="w-52 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowCommandPalette(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
            >
              ⌘K
            </button>

            {activeProject && (
              <>
                <button
                  type="button"
                  onClick={() => setShowStudyExecute(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Изучить и выполнить
                </button>
                <button
                  type="button"
                  onClick={() => setShowAIGenerator(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Bot className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  AI-генератор задач
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateTaskDefaultStatus('todo');
                    setShowCreateTask(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Новая задача
                </button>
              </>
            )}
          </div>
        </header>

        {/* Banner Notice */}
        {bannerNotice && (
          <div
            className={`px-6 py-2.5 text-xs flex items-center justify-between gap-4 border-b ${
              bannerNotice.type === 'error'
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
                : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900/60 text-blue-800 dark:text-blue-300'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span>{bannerNotice.text}</span>
              {bannerNotice.retryTask && (
                <button
                  type="button"
                  onClick={() => {
                    const retry = bannerNotice.retryTask;
                    if (retry) {
                      void handleDispatchOpenCode(retry.task, retry.targetStatus);
                    }
                  }}
                  className="font-medium underline hover:opacity-80 whitespace-nowrap shrink-0"
                >
                  Повторить
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setBannerNotice(null)}
              className="p-1 hover:opacity-70"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Viewport Content */}
        <main className="flex-1 overflow-y-auto p-6">
          {!projectsLoaded ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse"
                />
              ))}
            </div>
          ) : !activeProject ? (
            <div className="max-w-xl mx-auto mt-16 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-5">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Добро пожаловать в KodaDesk
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Создайте свой первый проект с нуля или разверните готовый стартовый проект с примерами задач, чек-листов и интеграции OpenCode.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={seedingStarter}
                  onClick={() => void handleSeedStarter()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  {seedingStarter ? 'Создание проекта...' : 'Создать стартовый проект с задачами'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateProject(true)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Создать пустой проект
                </button>
              </div>
            </div>
          ) : activeTab === 'board' ? (
            <KanbanBoard
              tasks={filteredTasks}
              dispatchingTaskId={dispatchingTaskId}
              onSelectTask={(t) => setSelectedTaskId(t.id)}
              onMoveTask={async (task, newStatus) => {
                await updateTaskStatus(activeProject.id, task.id, newStatus, task.progressPercent);
              }}
              onOpenNewTask={(defaultStatus) => {
                setCreateTaskDefaultStatus(defaultStatus);
                setShowCreateTask(true);
              }}
              onDispatchOpenCode={(task) => void handleDispatchOpenCode(task)}
              onCancelOpenCode={handleCancelOpenCode}
            />
          ) : activeTab === 'backlog' ? (
            <BacklogView
              tasks={filteredTasks}
              activeSprintName={activeProject.activeSprintName}
              dispatchingTaskId={dispatchingTaskId}
              onSelectTask={(t) => setSelectedTaskId(t.id)}
              onChangeStatus={async (task, status) => {
                await updateTaskStatus(activeProject.id, task.id, status, task.progressPercent);
              }}
              onOpenNewTask={(status) => {
                setCreateTaskDefaultStatus(status || 'backlog');
                setShowCreateTask(true);
              }}
              onDispatchOpenCode={(task) => void handleDispatchOpenCode(task)}
              onCancelOpenCode={handleCancelOpenCode}
              onExportCsv={handleExportCsv}
              onExportJson={handleExportJson}
              onImportJson={handleImportJson}
            />
          ) : activeTab === 'pipeline' ? (
            <PipelineWorkspaceView
              project={activeProject}
              tasks={tasks}
              runs={pipelineRuns}
              openCodeConfig={openCodeConfig}
              requestedMode={pipelineMode}
              requestedTaskId={pipelineTaskId}
              onModeChange={(nextMode) => setPipelineMode(nextMode)}
              onSaveRun={async (run) => savePipelineRun(user.uid, activeProject.id, run)}
              onDeleteRun={async (runId) => deletePipelineRun(activeProject.id, runId)}
              onCreateTasks={async (drafts) => {
                await createTasksBatch(
                  user.uid,
                  activeProject,
                  drafts.map((d) => ({
                    ...d,
                    assigneeName: user.displayName || 'Команда',
                  })),
                );
              }}
              onSyncTaskFromPipeline={async (task, patch) => {
                const nextSubtasks = [...(task.subtasks || [])];
                if (patch.appendSubtasks && patch.appendSubtasks.length > 0) {
                  patch.appendSubtasks.forEach((title, idx) => {
                    if (!nextSubtasks.some((s) => s.title === title) && nextSubtasks.length < 20) {
                      nextSubtasks.push({
                        id: `pipesub_${Date.now()}_${idx}`,
                        title: title.slice(0, 200),
                        done: patch.status === 'done',
                      });
                    }
                  });
                }
                const nextDescription = patch.appendDescriptionNote
                  ? [task.description, patch.appendDescriptionNote].filter(Boolean).join('\n\n')
                  : task.description;
                await updateTaskDetails(activeProject.id, task.id, {
                  title: task.title,
                  description: nextDescription,
                  priority: task.priority,
                  type: task.type,
                  storyPoints: task.storyPoints,
                  sprintName: task.sprintName,
                  assigneeName: task.assigneeName,
                  subtasks: nextSubtasks,
                  tags: task.tags,
                  progressPercent: patch.progressPercent ?? task.progressPercent,
                  status: patch.status ?? task.status,
                });
              }}
            />
          ) : activeTab === 'progress' ? (
            <AIProgressView
              project={activeProject}
              tasks={tasks}
              reports={reports}
              openCodeConfig={openCodeConfig}
              onSaveReport={async (rep) => {
                await saveProgressReport(user.uid, activeProject.id, rep);
              }}
            />
          ) : (
            <OpenCodeProviderView
              config={openCodeConfig}
              sessions={openCodeSessions}
              onSaveConfig={async (nextCfg) => {
                await saveOpenCodeConfig(user.uid, nextCfg);
                setOpenCodeConfig({ ...openCodeConfig, ...nextCfg, ownerId: user.uid });
              }}
            />
          )}
        </main>
      </div>

      {/* Drawers & Modals */}
      <TaskDrawer
        task={selectedTask}
        openCodeConfig={openCodeConfig}
        onClose={() => setSelectedTaskId(null)}
        onSave={async (taskId, patch) => {
          if (!activeProject) return;
          await updateTaskDetails(activeProject.id, taskId, patch);
          setSelectedTaskId(null);
        }}
        onDelete={async (taskId) => {
          if (!activeProject) return;
          await deleteTask(activeProject.id, taskId);
          setSelectedTaskId(null);
        }}
        onDispatchOpenCode={handleDispatchOpenCode}
        onCancelOpenCode={handleCancelOpenCode}
        onFollowUpOpenCode={async (task, instruction) => {
          if (!user || !activeProject) return;
          const controller = new AbortController();
          const key = createOpenCodeIdempotencyKey(`${task.id}_followup`);
          dispatchControllersRef.current.set(task.id, { controller, idempotencyKey: key });
          setDispatchingTaskId(task.id);
          setBannerNotice(null);
          try {
            const result = await sendOpenCodeFollowUp({
              task,
              instruction,
              config: openCodeConfig,
              signal: controller.signal,
            });
            await recordOpenCodeDispatchResult(user.uid, activeProject.id, task, {
              externalSessionId: result.externalSessionId,
              providerId: openCodeConfig.providerId,
              modelId: openCodeConfig.modelId,
              prompt: instruction,
              output: result.output,
              status: result.status,
            });
            setBannerNotice({
              type: 'info',
              text: `Ответ от ${result.providerLabel} для ${task.issueKey} сохранён.`,
            });
          } catch (err) {
            const isCancelled =
              err instanceof OpenCodeCancelledClientError || controller.signal.aborted;
            setBannerNotice({
              type: isCancelled ? 'info' : 'error',
              text: isCancelled
                ? 'Уточнение для OpenCode отменено.'
                : err instanceof Error
                  ? err.message
                  : 'Ошибка уточнения в OpenCode.',
            });
          } finally {
            dispatchControllersRef.current.delete(task.id);
            setDispatchingTaskId((prev) => (prev === task.id ? null : prev));
          }
        }}
        onOpenInPipeline={(task, mode) => {
          setPipelineTaskId(task.id);
          setPipelineMode(mode);
          setActiveTab('pipeline');
          setSelectedTaskId(null);
        }}
        isDispatchingOpenCode={dispatchingTaskId === selectedTask?.id}
      />

      {activeProject && (
        <StudyAndExecuteModal
          open={showStudyExecute}
          project={activeProject}
          tasks={tasks}
          openCodeConfig={openCodeConfig}
          onClose={() => setShowStudyExecute(false)}
          onExecuteTask={handleDispatchOpenCode}
        />
      )}

      {activeProject && (
        <AITaskGeneratorModal
          open={showAIGenerator}
          project={activeProject}
          existingTasks={tasks}
          openCodeConfig={openCodeConfig}
          onClose={() => setShowAIGenerator(false)}
          onImportTasks={async (drafts: GeneratedTaskDraft[]) => {
            await createTasksBatch(
              user.uid,
              activeProject,
              drafts.map((d) => ({
                ...d,
                assigneeName: user.displayName || 'Команда',
              })),
            );
          }}
        />
      )}

      <CreateProjectModal
        open={showCreateProject}
        onClose={() => setShowCreateProject(false)}
        onCreate={async (input) => {
          const created = await createProject(user.uid, input);
          setActiveProjectId(created.id);
        }}
      />

      {activeProject && (
        <CreateTaskModal
          open={showCreateTask}
          defaultStatus={createTaskDefaultStatus}
          defaultAssignee={user.displayName || user.email || 'Инженер'}
          onClose={() => setShowCreateTask(false)}
          onCreate={async (input) => {
            await createTask(user.uid, activeProject, input);
          }}
        />
      )}

      <CommandPalette
        open={showCommandPalette}
        tasks={tasks}
        onClose={() => setShowCommandPalette(false)}
        onSelectTask={(t) => setSelectedTaskId(t.id)}
        onSwitchTab={setActiveTab}
        onOpenPipelineMode={(mode) => {
          setPipelineMode(mode);
          setActiveTab('pipeline');
        }}
        onOpenNewTask={() => {
          setCreateTaskDefaultStatus('todo');
          setShowCreateTask(true);
        }}
        onOpenAIGenerator={() => setShowAIGenerator(true)}
      />
    </div>
  );
}
