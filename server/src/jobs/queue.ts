import fs from 'node:fs';
import path from 'node:path';
import type { Job } from '../../../shared/types.ts';
import type { AgentRunner, RunnerEvent } from '../runner/types.ts';
import type { Bus } from './bus.ts';
import type { JobRepo, NewJob } from './repo.ts';

export interface JobContext {
  job: Job;
  signal: AbortSignal;
  runner: AgentRunner;
  emit: (e: RunnerEvent) => void;
  logRaw: (line: string) => void;
  /** Queue a follow-up job (e.g. script → originality review). */
  enqueue: JobQueue['enqueue'];
}

/** A phase knows how to execute one job (build prompt, call runner, store outputs). */
export interface PhaseHandler {
  phase: string;
  agent: string;
  /** false for code-only phases (TTS, captions) that never call the agent runner. */
  usesRunner?: boolean | ((job: Job) => boolean);
  execute(ctx: JobContext): Promise<{ result?: unknown; costUsd?: number }>;
}

export interface QueueOptions {
  repo: JobRepo;
  bus: Bus;
  handlers: PhaseHandler[];
  logDir: string;
  concurrency: () => number; // read on every pump so Settings changes apply live
  runner: () => AgentRunner; // resolved per job so Settings changes apply live
  onFinished?: (job: Job) => void; // after success/failure/cancel is recorded
  onEnqueued?: (job: Job) => void;
}

export class JobQueue {
  private running = new Map<string, AbortController>();
  private handlers: Map<string, PhaseHandler>;
  private idleWaiters: (() => void)[] = [];

  constructor(private o: QueueOptions) {
    this.handlers = new Map(o.handlers.map((h) => [h.phase, h]));
    fs.mkdirSync(o.logDir, { recursive: true });
  }

  get runningCount() {
    return this.running.size;
  }

  /** Call once at boot. */
  recover() {
    this.o.repo.failInterrupted();
    this.pump();
  }

  enqueue(spec: Omit<NewJob, 'agent'> & { agent?: string }): Job {
    const handler = this.handlers.get(spec.phase);
    if (!handler) throw new Error(`Unknown phase: ${spec.phase}`);
    const job = this.o.repo.create({ ...spec, agent: spec.agent ?? handler.agent });
    this.o.onEnqueued?.(job);
    this.o.bus.jobUpdated(job);
    queueMicrotask(() => this.pump());
    return job;
  }

  /** Retry = new job with the same input (history of the failed attempt is kept). */
  retry(id: string): Job {
    const old = this.o.repo.get(id);
    if (!old) throw Object.assign(new Error('Job not found'), { statusCode: 404 });
    if (old.status !== 'failed' && old.status !== 'cancelled') {
      throw Object.assign(new Error(`Only failed or cancelled jobs can be retried (status: ${old.status})`), { statusCode: 409 });
    }
    return this.enqueue({ phase: old.phase, agent: old.agent, channelId: old.channel_id, videoId: old.video_id, input: old.input });
  }

  cancel(id: string): Job {
    const job = this.o.repo.get(id);
    if (!job) throw Object.assign(new Error('Job not found'), { statusCode: 404 });
    if (job.status === 'queued') {
      const j = this.o.repo.finish(id, 'cancelled', { error: 'Cancelled before start' });
      this.o.onFinished?.(j);
      this.o.bus.jobUpdated(j);
      return j;
    }
    const ac = this.running.get(id);
    if (ac) ac.abort();
    return job;
  }

  /** Resolves when nothing is running or queued (used by tests and graceful shutdown). */
  idle(): Promise<void> {
    if (this.running.size === 0 && !this.o.repo.nextQueued()) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  async shutdown() {
    for (const ac of this.running.values()) ac.abort();
    await this.idle();
  }

  pump() {
    while (this.running.size < Math.max(1, this.o.concurrency())) {
      const next = this.o.repo.nextQueued();
      if (!next) break;
      this.start(next);
    }
    if (this.running.size === 0 && !this.o.repo.nextQueued()) {
      this.idleWaiters.splice(0).forEach((r) => r());
    }
  }

  private start(queued: Job) {
    const { repo, bus } = this.o;
    const handler = this.handlers.get(queued.phase);
    const logPath = path.join(this.o.logDir, `${queued.id}.jsonl`);
    const job = repo.markRunning(queued.id, logPath); // synchronous → never picked twice
    const ac = new AbortController();
    this.running.set(job.id, ac);
    bus.jobUpdated(job);

    const log = fs.createWriteStream(logPath, { flags: 'a' });
    const emit = (e: RunnerEvent) => {
      bus.jobEvent(repo.addEvent(job.id, e.type, e));
    };
    const logRaw = (line: string) => log.write(line + '\n');

    void (async () => {
      let final: Job;
      try {
        if (!handler) throw new Error(`Unknown phase: ${job.phase}`);
        const runner = this.o.runner();
        emit({
          type: 'log',
          level: 'info',
          message: (typeof handler.usesRunner === 'function' ? handler.usesRunner(job) : handler.usesRunner !== false)
            ? `Started ${job.agent} via ${runner.kind} runner`
            : `Started ${job.phase} (${job.agent})`,
        });
        const out = await handler.execute({ job, signal: ac.signal, runner, emit, logRaw, enqueue: (spec) => this.enqueue(spec) });
        if (ac.signal.aborted) throw new Error('Cancelled');
        final = repo.finish(job.id, 'succeeded', { result: out.result, costUsd: out.costUsd });
        emit({ type: 'log', level: 'info', message: 'Job succeeded' });
      } catch (err) {
        const message = (err as Error).message || String(err);
        const status = ac.signal.aborted ? 'cancelled' : 'failed';
        emit({ type: 'log', level: status === 'failed' ? 'error' : 'warn', message: status === 'failed' ? message : 'Cancelled' });
        final = repo.finish(job.id, status, { error: status === 'cancelled' ? 'Cancelled' : message });
      } finally {
        log.end();
        this.running.delete(job.id);
      }
      try {
        this.o.onFinished?.(final);
      } catch (err) {
        console.error('onFinished hook failed', err);
      }
      bus.jobUpdated(final);
      this.pump();
    })();
  }
}
