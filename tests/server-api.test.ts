import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.KODADESK_NO_LISTEN = '1';

const { createApp } = await import('../server.ts');

describe('Server HTTP API endpoints & OpenCode lifecycle', () => {
  let apiServer: http.Server;
  let apiBaseUrl = '';

  let mockOpenCodeServer: http.Server;
  let mockOpenCodeBaseUrl = '';
  let mockOpenCodeHits = 0;
  let mockDelayMs = 15;

  before(async () => {
    mockOpenCodeServer = http.createServer((req, res) => {
      mockOpenCodeHits += 1;
      let aborted = false;
      req.on('close', () => {
        if (!res.writableEnded) {
          aborted = true;
        }
      });

      const timer = setTimeout(() => {
        if (aborted || res.writableEnded) return;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `zen_mock_${mockOpenCodeHits}`,
            choices: [{ message: { content: 'Mock OpenCode execution plan ready' } }],
          }),
        );
      }, mockDelayMs);

      req.on('aborted', () => clearTimeout(timer));
    });

    await new Promise<void>((resolve) => {
      mockOpenCodeServer.listen(0, '127.0.0.1', () => resolve());
    });
    const mockAddr = mockOpenCodeServer.address() as AddressInfo;
    mockOpenCodeBaseUrl = `http://127.0.0.1:${mockAddr.port}`;

    const app = await createApp({ withFrontend: false });
    apiServer = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => apiServer.once('listening', resolve));
    const apiAddr = apiServer.address() as AddressInfo;
    apiBaseUrl = `http://127.0.0.1:${apiAddr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockOpenCodeServer.close(() => resolve()));
  });

  it('GET /api/health returns server readiness status', async () => {
    const res = await fetch(`${apiBaseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; service: string };
    assert.equal(body.ok, true);
    assert.equal(body.service, 'KodaDesk Server');
  });

  it('POST /api/opencode/check validates builtin mode and rejects SSRF URLs', async () => {
    const okRes = await fetch(`${apiBaseUrl}/api/opencode/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'builtin_gemini' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { ok: boolean; reachable: boolean; catalog: unknown[] };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.reachable, true);
    assert.ok(okBody.catalog.length > 0);

    const ssrfRes = await fetch(`${apiBaseUrl}/api/opencode/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'local_server',
        serverUrl: 'http://169.254.169.254/latest/meta-data',
      }),
    });
    assert.equal(ssrfRes.status, 502);
    const ssrfBody = (await ssrfRes.json()) as { ok: boolean; message: string };
    assert.equal(ssrfBody.ok, false);
    assert.match(ssrfBody.message, /заблокирован/);
  });

  it('validates required inputs across AI and Pipeline endpoints', async () => {
    const decomposeRes = await fetch(`${apiBaseUrl}/api/ai/decompose-tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: '   ' }),
    });
    assert.equal(decomposeRes.status, 400);

    const progressRes = await fetch(`${apiBaseUrl}/api/ai/analyze-progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tasks: [] }),
    });
    assert.equal(progressRes.status, 400);

    const studyRes = await fetch(`${apiBaseUrl}/api/ai/study-tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tasks: [{ id: '1', status: 'done' }] }),
    });
    assert.equal(studyRes.status, 400);

    const ideasRes = await fetch(`${apiBaseUrl}/api/ai/pipeline/ideas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: '' }),
    });
    assert.equal(ideasRes.status, 400);

    const solutionsRes = await fetch(`${apiBaseUrl}/api/ai/pipeline/solutions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: '', ideaTitle: '' }),
    });
    assert.equal(solutionsRes.status, 400);

    const dispatchRes = await fetch(`${apiBaseUrl}/api/opencode/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issueKey: 'KOD-1' }),
    });
    assert.equal(dispatchRes.status, 400);
  });

  it('deduplicates concurrent OpenCode dispatches using idempotencyKey', async () => {
    mockOpenCodeHits = 0;
    mockDelayMs = 60;

    const payload = {
      issueKey: 'KOD-10',
      title: 'Implement async dispatch lifecycle',
      providerMode: 'zen_gateway',
      serverUrl: mockOpenCodeBaseUrl,
      providerId: 'opencode',
      modelId: 'grok-code',
      gitBranch: 'feat/lifecycle',
      idempotencyKey: 'idem_kod_10_batch_1',
    };

    const [resA, resB] = await Promise.all([
      fetch(`${apiBaseUrl}/api/opencode/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      fetch(`${apiBaseUrl}/api/opencode/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    const bodyA = (await resA.json()) as { externalSessionId: string; deduplicated: boolean };
    const bodyB = (await resB.json()) as { externalSessionId: string; deduplicated: boolean };
    assert.equal(mockOpenCodeHits, 1);
    assert.equal(bodyA.externalSessionId, bodyB.externalSessionId);
    assert.equal(bodyA.deduplicated || bodyB.deduplicated, true);
  });

  it('supports explicit cancellation via /api/opencode/cancel and returns HTTP 499', async () => {
    mockDelayMs = 2000;
    const cancelKey = 'idem_cancel_test_1';

    const dispatchPromise = fetch(`${apiBaseUrl}/api/opencode/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        issueKey: 'KOD-11',
        title: 'Long running task',
        providerMode: 'zen_gateway',
        serverUrl: mockOpenCodeBaseUrl,
        providerId: 'opencode',
        modelId: 'grok-code',
        idempotencyKey: cancelKey,
      }),
    });

    await new Promise((r) => setTimeout(r, 40));

    const cancelRes = await fetch(`${apiBaseUrl}/api/opencode/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: cancelKey }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as { ok: boolean; cancelled: boolean };
    assert.equal(cancelBody.cancelled, true);

    const dispatchRes = await dispatchPromise;
    assert.equal(dispatchRes.status, 499);
    const dispatchBody = (await dispatchRes.json()) as { cancelled: boolean };
    assert.equal(dispatchBody.cancelled, true);
  });

  it('enforces OpenCode timeoutMs and returns HTTP 504 on timeout', async () => {
    mockDelayMs = 6500;
    const timeoutRes = await fetch(`${apiBaseUrl}/api/opencode/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        issueKey: 'KOD-12',
        title: 'Slow OpenCode response',
        providerMode: 'zen_gateway',
        serverUrl: mockOpenCodeBaseUrl,
        providerId: 'opencode',
        modelId: 'grok-code',
        timeoutMs: 5000, // clamped minimum 5s
        idempotencyKey: 'idem_timeout_test_1',
      }),
    });

    assert.equal(timeoutRes.status, 504);
    const body = (await timeoutRes.json()) as { error: string };
    assert.match(body.error, /таймаут/i);
  });
});
