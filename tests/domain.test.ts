import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampOpenCodeTimeout,
  createIdempotentDispatchRegistry,
  createOpenCodeCancelledError,
  extractJsonObject,
  formatAiHttpError,
  isCancelledError,
  isTransientAiError,
  validateSafeOpenCodeUrl,
} from '../server/opencodeLifecycle.ts';
import {
  calculateCompletionRate,
  escapeCsvCell,
  exportProjectBackupJson,
  exportTasksToCsv,
  parseProjectBackupTasks,
} from '../src/utils/projectExport.ts';
import type { Project, TaskItem } from '../src/types.ts';

describe('OpenCode lifecycle domain logic', () => {
  it('validates safe HTTP/HTTPS URLs and blocks metadata/SSRF hosts', () => {
    const local = validateSafeOpenCodeUrl(' http://localhost:4096 ');
    assert.equal(local.origin, 'http://localhost:4096');

    const zen = validateSafeOpenCodeUrl('https://opencode.ai/zen/v1');
    assert.equal(zen.hostname, 'opencode.ai');

    assert.throws(() => validateSafeOpenCodeUrl('not-a-url'), /Некорректный формат URL/);
    assert.throws(() => validateSafeOpenCodeUrl('ftp://localhost:4096'), /HTTP и HTTPS/);
    assert.throws(
      () => validateSafeOpenCodeUrl('http://169.254.169.254/latest/meta-data'),
      /заблокирован/,
    );
    assert.throws(
      () => validateSafeOpenCodeUrl('http://metadata.google.internal/computeMetadata'),
      /заблокирован/,
    );
  });

  it('extracts JSON from markdown fences or prose wrappers', () => {
    const fenced = 'Ответ:\n```json\n{"tasks":[{"title":"A"}]}\n```\nГотово';
    assert.equal(extractJsonObject(fenced), '{"tasks":[{"title":"A"}]}');

    const braced = 'Результат: {"ok":true,"count":2} конец';
    assert.equal(extractJsonObject(braced), '{"ok":true,"count":2}');
  });

  it('detects transient errors and formats HTTP errors accurately', () => {
    assert.equal(isTransientAiError(new Error('503 UNAVAILABLE')), true);
    assert.equal(isTransientAiError(new Error('429 RESOURCE_EXHAUSTED')), true);
    assert.equal(isTransientAiError(new Error('Validation failed')), false);

    assert.equal(formatAiHttpError(new Error('503 UNAVAILABLE'), 'fallback').status, 503);
    assert.equal(formatAiHttpError(new Error('429 RESOURCE_EXHAUSTED'), 'fallback').status, 429);
    assert.equal(formatAiHttpError(new Error('PERMISSION_DENIED'), 'fallback').status, 403);
    assert.equal(formatAiHttpError(new Error('Таймаут ожидания'), 'fallback').status, 504);

    const cancelErr = createOpenCodeCancelledError();
    assert.equal(isCancelledError(cancelErr), true);
    const formattedCancel = formatAiHttpError(cancelErr, 'fallback');
    assert.equal(formattedCancel.status, 499);
    assert.equal(formattedCancel.cancelled, true);
  });

  it('clamps OpenCode timeouts within 5s..120s', () => {
    assert.equal(clampOpenCodeTimeout(undefined, 25000), 25000);
    assert.equal(clampOpenCodeTimeout(1000, 25000), 5000);
    assert.equal(clampOpenCodeTimeout(999999, 25000), 120000);
    assert.equal(clampOpenCodeTimeout(45000, 25000), 45000);
  });

  it('deduplicates concurrent and recent dispatches by idempotencyKey', async () => {
    const registry = createIdempotentDispatchRegistry(60_000);
    let runs = 0;

    const slowRunner = async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 40));
      return { sessionId: `sess_${runs}` };
    };

    const [first, second] = await Promise.all([
      registry.run('key_1', slowRunner),
      registry.run('key_1', slowRunner),
    ]);

    assert.equal(runs, 1);
    assert.equal(first.deduplicated, false);
    assert.equal(second.deduplicated, true);
    assert.deepEqual(first.value, second.value);

    const third = await registry.run('key_1', slowRunner);
    assert.equal(runs, 1);
    assert.equal(third.deduplicated, true);
  });

  it('cancels in-flight idempotent execution and allows subsequent retry', async () => {
    const registry = createIdempotentDispatchRegistry(60_000);
    let runs = 0;

    const firstAttempt = registry.run('retry_key', (signal) => {
      runs += 1;
      return new Promise((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => reject(createOpenCodeCancelledError()),
          { once: true },
        );
      });
    });

    assert.equal(registry.hasInFlight('retry_key'), true);
    const cancelled = registry.cancel('retry_key');
    assert.equal(cancelled, true);
    await assert.rejects(firstAttempt, /отменено/i);

    const retryAttempt = await registry.run('retry_key', async () => {
      runs += 1;
      return { ok: true };
    });
    assert.equal(runs, 2);
    assert.equal(retryAttempt.deduplicated, false);
    assert.deepEqual(retryAttempt.value, { ok: true });
  });
});

describe('Project export and backup utilities', () => {
  const sampleProject: Project = {
    id: 'proj_1',
    ownerId: 'user_1',
    key: 'KOD',
    name: 'KodaDesk Core',
    description: 'Platform workspace',
    activeSprintName: 'Спринт 14',
    taskCounter: 2,
  };

  const sampleTasks: TaskItem[] = [
    {
      id: 't1',
      projectId: 'proj_1',
      ownerId: 'user_1',
      issueKey: 'KOD-1',
      title: 'Fix "CSV", escaping & quotes',
      description: '=SUM(A1:A2)',
      status: 'done',
      priority: 'high',
      type: 'bug',
      storyPoints: 5,
      sprintName: 'Спринт 14',
      assigneeName: 'Анна',
      progressPercent: 100,
      subtasks: [{ id: 's1', title: 'Step 1', done: true }],
      tags: ['csv', 'export'],
      aiGenerated: false,
      opencodeSessionId: 'oc_1',
      opencodeStatus: 'completed',
      opencodeSummary: 'Done',
    },
    {
      id: 't2',
      projectId: 'proj_1',
      ownerId: 'user_1',
      issueKey: 'KOD-2',
      title: 'Add retry lifecycle',
      description: 'Details',
      status: 'in_progress',
      priority: 'critical',
      type: 'feature',
      storyPoints: 3,
      sprintName: 'Спринт 14',
      assigneeName: 'Борис',
      progressPercent: 50,
      subtasks: [],
      tags: ['opencode'],
      aiGenerated: true,
      opencodeSessionId: '',
      opencodeStatus: 'failed',
      opencodeSummary: 'Timeout',
    },
  ];

  it('calculates completion rate weighted by story points or count', () => {
    assert.equal(calculateCompletionRate(sampleTasks), 63); // 5 / 8 = 62.5 -> 63
    assert.equal(calculateCompletionRate([]), 0);
    assert.equal(
      calculateCompletionRate([
        { status: 'done', storyPoints: 0 },
        { status: 'todo', storyPoints: 0 },
      ]),
      50,
    );
  });

  it('escapes CSV cells and produces valid UTF-8 BOM CSV', () => {
    assert.equal(escapeCsvCell('simple'), 'simple');
    assert.equal(escapeCsvCell('a, "b"'), '"a, ""b"""');
    assert.equal(escapeCsvCell('=1+1'), "'=1+1");

    const csv = exportTasksToCsv(sampleTasks);
    assert.ok(csv.startsWith('\uFEFFКлюч,Название,'));
    assert.ok(csv.includes('"Fix ""CSV"", escaping & quotes"'));
    assert.ok(csv.includes("'=SUM(A1:A2)"));
  });

  it('exports full JSON backup and parses tasks back safely', () => {
    const rawJson = exportProjectBackupJson({
      project: sampleProject,
      tasks: sampleTasks,
      reports: [],
      sessions: [],
      pipelineRuns: [],
    });
    const parsed = parseProjectBackupTasks(rawJson);
    assert.equal(parsed.sourceProjectName, 'KodaDesk Core');
    assert.equal(parsed.tasks.length, 2);
    assert.equal(parsed.tasks[0].type, 'bug');
    assert.deepEqual(parsed.tasks[0].subtasks, ['Step 1']);
    assert.equal(parsed.tasks[1].priority, 'critical');

    assert.throws(() => parseProjectBackupTasks('{bad'), /корректный JSON/);
    assert.throws(() => parseProjectBackupTasks('{"tasks":[]}'), /не найдено ни одной задачи/);
  });
});
