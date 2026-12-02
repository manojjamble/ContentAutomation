import crypto from 'node:crypto';
import type { Job, JobEvent, JobStatus } from '../../../shared/types.ts';
import type { DB } from '../db/index.ts';

type JobRow = Omit<Job, 'input' | 'result'> & { input: string; result: string | null };

const toJob = (r: JobRow): Job => ({ ...r, input: JSON.parse(r.input), result: r.result ? JSON.parse(r.result) : null });

export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
const now = () => new Date().toISOString();

export interface NewJob {
  phase: string;
  agent: string;
  channelId?: number | null;
  videoId?: string | null;
  input?: unknown;
}

export class JobRepo {
  constructor(private db: DB) {}

  create(spec: NewJob): Job {
    const id = newId('job');
    this.db
      .prepare(
        `INSERT INTO jobs (id, video_id, channel_id, phase, agent, status, input, created_at)
         VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
      )
      .run(id, spec.videoId ?? null, spec.channelId ?? null, spec.phase, spec.agent, JSON.stringify(spec.input ?? {}), now());
    return this.get(id)!;
  }

  get(id: string): Job | undefined {
    const r = this.db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as JobRow | undefined;
    return r && toJob(r);
  }

  list(filter: { channelId?: number; videoId?: string; status?: JobStatus; phase?: string; limit?: number } = {}): Job[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.channelId !== undefined) (where.push('channel_id = ?'), args.push(filter.channelId));
    if (filter.videoId !== undefined) (where.push('video_id = ?'), args.push(filter.videoId));
    if (filter.status) (where.push('status = ?'), args.push(filter.status));
    if (filter.phase) (where.push('phase = ?'), args.push(filter.phase));
    const sql = `SELECT * FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY created_at DESC, rowid DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, filter.limit ?? 100) as JobRow[]).map(toJob);
  }

  /** Queued or running job for a video, if any. */
  activeForVideo(videoId: string): Job | undefined {
    const r = this.db
      .prepare(`SELECT * FROM jobs WHERE video_id = ? AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1`)
      .get(videoId) as JobRow | undefined;
    return r && toJob(r);
  }

  /** Oldest queued job (FIFO). */
  nextQueued(): Job | undefined {
    const r = this.db
      .prepare(`SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1`)
      .get() as JobRow | undefined;
    return r && toJob(r);
  }

  markRunning(id: string, logPath: string): Job {
    this.db.prepare(`UPDATE jobs SET status='running', started_at=?, log_path=?, error=NULL WHERE id=?`).run(now(), logPath, id);
    return this.get(id)!;
  }

  finish(id: string, status: Extract<JobStatus, 'succeeded' | 'failed' | 'cancelled'>, extra: { error?: string; result?: unknown; costUsd?: number } = {}): Job {
    const job = this.get(id)!;
    const finished = now();
    const duration = job.started_at ? Date.parse(finished) - Date.parse(job.started_at) : null;
    this.db
      .prepare(`UPDATE jobs SET status=?, finished_at=?, duration_ms=?, error=?, result=?, cost_estimate=? WHERE id=?`)
      .run(
        status,
        finished,
        duration,
        extra.error ?? null,
        extra.result === undefined ? null : JSON.stringify(extra.result),
        extra.costUsd ?? null,
        id,
      );
    return this.get(id)!;
  }

  /** On boot: jobs left `running` by a crash/restart can't be resumed. */
  failInterrupted(): number {
    return this.db
      .prepare(`UPDATE jobs SET status='failed', finished_at=?, error='Interrupted: server restarted while running' WHERE status='running'`)
      .run(now()).changes;
  }

  addEvent(jobId: string, type: string, payload: unknown): JobEvent {
    const ts = now();
    const info = this.db
      .prepare(`INSERT INTO events (job_id, ts, type, payload) VALUES (?, ?, ?, ?)`)
      .run(jobId, ts, type, JSON.stringify(payload));
    return { id: Number(info.lastInsertRowid), job_id: jobId, ts, type, payload };
  }

  events(jobId: string, afterId = 0): JobEvent[] {
    return (
      this.db.prepare(`SELECT * FROM events WHERE job_id = ? AND id > ? ORDER BY id`).all(jobId, afterId) as (Omit<JobEvent, 'payload'> & {
        payload: string;
      })[]
    ).map((e) => ({ ...e, payload: JSON.parse(e.payload) }));
  }
}
