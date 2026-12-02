import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../src/db/index.ts';
import { Bus } from '../src/jobs/bus.ts';
import { JobQueue, type PhaseHandler } from '../src/jobs/queue.ts';
import { JobRepo } from '../src/jobs/repo.ts';
import { MockRunner } from '../src/runner/mockRunner.ts';

/** A handler whose jobs block until the test releases them. */
function controllable() {
  const gates = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  const started: string[] = [];
  let maxConcurrent = 0;
  let current = 0;
  const handler: PhaseHandler = {
    phase: 'test',
    agent: 'test-agent',
    execute: ({ job, signal, emit }) =>
      new Promise((resolve, reject) => {
        started.push(job.id);
        current++;
        maxConcurrent = Math.max(maxConcurrent, current);
        emit({ type: 'text', text: `hello from ${job.id}` });
        const done = () => current--;
        gates.set(job.id, {
          resolve: () => (done(), resolve({ result: { ok: job.id }, costUsd: 0.01 })),
          reject: (e) => (done(), reject(e)),
        });
        signal.addEventListener('abort', () => (done(), reject(new Error('aborted'))), { once: true });
      }),
  };
  return { handler, gates, started, stats: () => ({ maxConcurrent, current }) };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

let db: DB, repo: JobRepo, bus: Bus, logDir: string;
beforeEach(() => {
  db = openDb(':memory:');
  repo = new JobRepo(db);
  bus = new Bus();
  logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-logs-'));
});
afterEach(() => db.close());

function makeQueue(handler: PhaseHandler, concurrency = 2) {
  let limit = concurrency;
  const q = new JobQueue({ repo, bus, handlers: [handler], logDir, concurrency: () => limit, runner: () => new MockRunner() });
  return { q, setLimit: (n: number) => (limit = n) };
}

describe('JobQueue', () => {
  it('never runs more than the concurrency limit and runs FIFO', async () => {
    const c = controllable();
    const { q } = makeQueue(c.handler, 2);
    const jobs = Array.from({ length: 5 }, () => q.enqueue({ phase: 'test' }));
    await tick();
    expect(c.started).toEqual([jobs[0].id, jobs[1].id]);
    expect(repo.get(jobs[2].id)!.status).toBe('queued');

    c.gates.get(jobs[0].id)!.resolve();
    await tick();
    expect(c.started).toEqual([jobs[0].id, jobs[1].id, jobs[2].id]);

    for (const j of jobs.slice(1)) {
      await tick();
      c.gates.get(j.id)?.resolve();
      await tick();
      c.gates.get(j.id)?.resolve();
    }
    await q.idle();
    expect(c.stats().maxConcurrent).toBe(2);
    expect(jobs.map((j) => repo.get(j.id)!.status)).toEqual(Array(5).fill('succeeded'));
  });

  it('applies concurrency changes on the next pump', async () => {
    const c = controllable();
    const { q, setLimit } = makeQueue(c.handler, 1);
    const jobs = Array.from({ length: 3 }, () => q.enqueue({ phase: 'test' }));
    await tick();
    expect(c.started.length).toBe(1);
    setLimit(3);
    q.pump();
    expect(c.started.length).toBe(3);
    jobs.forEach((j) => c.gates.get(j.id)!.resolve());
    await q.idle();
  });

  it('records success with result, cost, duration, events and a log file', async () => {
    const c = controllable();
    const { q } = makeQueue(c.handler);
    const job = q.enqueue({ phase: 'test', channelId: null, input: { a: 1 } });
    await tick();
    c.gates.get(job.id)!.resolve();
    await q.idle();
    const done = repo.get(job.id)!;
    expect(done).toMatchObject({ status: 'succeeded', result: { ok: job.id }, cost_estimate: 0.01, input: { a: 1 } });
    expect(done.duration_ms).toBeGreaterThanOrEqual(0);
    expect(fs.existsSync(done.log_path!)).toBe(true);
    const types = repo.events(job.id).map((e) => e.type);
    expect(types).toEqual(['log', 'text', 'log']);
  });

  it('marks failures with the error and allows retry as a new job', async () => {
    const c = controllable();
    const { q } = makeQueue(c.handler);
    const job = q.enqueue({ phase: 'test', input: { x: 42 } });
    await tick();
    c.gates.get(job.id)!.reject(new Error('boom'));
    await q.idle();
    expect(repo.get(job.id)).toMatchObject({ status: 'failed', error: 'boom' });

    const retry = q.retry(job.id);
    expect(retry.id).not.toBe(job.id);
    expect(retry.input).toEqual({ x: 42 });
    await tick();
    c.gates.get(retry.id)!.resolve();
    await q.idle();
    expect(repo.get(retry.id)!.status).toBe('succeeded');
    expect(() => q.retry(retry.id)).toThrow(/Only failed or cancelled/);
  });

  it('cancels queued and running jobs', async () => {
    const c = controllable();
    const { q } = makeQueue(c.handler, 1);
    const running = q.enqueue({ phase: 'test' });
    const queued = q.enqueue({ phase: 'test' });
    await tick();
    expect(q.cancel(queued.id).status).toBe('cancelled');
    q.cancel(running.id);
    await q.idle();
    expect(repo.get(running.id)!.status).toBe('cancelled');
    expect(c.started).toEqual([running.id]);
  });

  it('emits job updates on the bus', async () => {
    const c = controllable();
    const { q } = makeQueue(c.handler);
    const seen: string[] = [];
    bus.onJob((j) => seen.push(j.status));
    const job = q.enqueue({ phase: 'test' });
    await tick();
    c.gates.get(job.id)!.resolve();
    await q.idle();
    expect(seen).toEqual(['queued', 'running', 'succeeded']);
  });

  it('fails jobs left running by a restart, then continues with queued ones', async () => {
    const stale = repo.create({ phase: 'test', agent: 'test-agent' });
    repo.markRunning(stale.id, '/dev/null');
    const waiting = repo.create({ phase: 'test', agent: 'test-agent' });
    const c = controllable();
    const { q } = makeQueue(c.handler);
    q.recover();
    expect(repo.get(stale.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/restarted/) });
    expect(c.started).toEqual([waiting.id]);
    c.gates.get(waiting.id)!.resolve();
    await q.idle();
  });

  it('rejects unknown phases', () => {
    const { q } = makeQueue(controllable().handler);
    expect(() => q.enqueue({ phase: 'nope' })).toThrow(/Unknown phase/);
  });
});
