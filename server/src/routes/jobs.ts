import type { FastifyInstance } from 'fastify';
import { JOB_STATUSES, type JobStatus } from '../../../shared/types.ts';
import type { Bus } from '../jobs/bus.ts';
import type { JobQueue } from '../jobs/queue.ts';
import type { JobRepo } from '../jobs/repo.ts';
import { openSse } from './sse.ts';

export async function jobRoutes(app: FastifyInstance, o: { repo: JobRepo; queue: JobQueue; bus: Bus }) {
  const { repo, queue, bus } = o;

  app.get<{ Querystring: { channelId?: string; status?: string; phase?: string; limit?: string } }>('/api/jobs', async (req) => {
    const q = req.query;
    return repo.list({
      channelId: q.channelId ? Number(q.channelId) : undefined,
      status: (JOB_STATUSES as readonly string[]).includes(q.status ?? '') ? (q.status as JobStatus) : undefined,
      phase: q.phase,
      limit: q.limit ? Math.min(500, Number(q.limit)) : undefined,
    });
  });

  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = repo.get(req.params.id);
    return job ?? reply.code(404).send({ error: 'Job not found' });
  });

  app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/api/jobs/:id/events', async (req, reply) => {
    if (!repo.get(req.params.id)) return reply.code(404).send({ error: 'Job not found' });
    return repo.events(req.params.id, Number(req.query.after ?? 0));
  });

  /** Live log for one job: replays stored events (after Last-Event-ID), then streams new ones. */
  app.get<{ Params: { id: string } }>('/api/jobs/:id/stream', async (req, reply) => {
    const job = repo.get(req.params.id);
    if (!job) return reply.code(404).send({ error: 'Job not found' });
    const after = Number(req.headers['last-event-id'] ?? 0) || 0;
    const offs: (() => void)[] = [];
    const sse = openSse(req, reply, () => offs.forEach((f) => f()));
    // Subscribe first, then replay, de-duplicating by id, so nothing is lost in between.
    let lastId = after;
    const pending: Parameters<Parameters<Bus['onJobEvent']>[1]>[0][] = [];
    let replaying = true;
    offs.push(
      bus.onJobEvent(job.id, (e) => {
        if (replaying) return void pending.push(e);
        if (e.id > lastId) (lastId = e.id), sse.send('event', e, e.id);
      }),
      bus.onJob((j) => sse.send('job', j), job.id),
    );
    sse.send('job', job);
    for (const e of [...repo.events(job.id, after), ...pending]) {
      if (e.id > lastId) (lastId = e.id), sse.send('event', e, e.id);
    }
    replaying = false;
  });

  /** Global feed of job status changes (drives list refreshes across the dashboard). */
  app.get('/api/stream', async (req, reply) => {
    const offs: (() => void)[] = [];
    const sse = openSse(req, reply, () => offs.forEach((f) => f()));
    offs.push(
      bus.onJob((j) => sse.send('job', j)),
      bus.onVideo((videoId) => sse.send('video', { videoId })),
    );
    sse.send('hello', { ok: true });
  });

  app.post<{ Params: { id: string } }>('/api/jobs/:id/cancel', async (req) => queue.cancel(req.params.id));
  app.post<{ Params: { id: string } }>('/api/jobs/:id/retry', async (req, reply) => reply.code(201).send(queue.retry(req.params.id)));
}
