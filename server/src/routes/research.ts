import type { FastifyInstance } from 'fastify';
import type { JobQueue } from '../jobs/queue.ts';
import type { JobRepo } from '../jobs/repo.ts';
import type { ChannelRepo } from '../repos/channels.ts';

export async function researchRoutes(app: FastifyInstance, o: { channels: ChannelRepo; jobs: JobRepo; queue: JobQueue }) {
  /** "Generate topic ideas": enqueue a topic-researcher job for the channel. */
  app.post<{ Params: { id: string } }>('/api/channels/:id/research', async (req, reply) => {
    const ch = o.channels.get(req.params.id);
    if (!ch) return reply.code(404).send({ error: 'Channel not found' });
    const active = o.jobs
      .list({ channelId: ch.id, phase: 'research', limit: 20 })
      .find((j) => j.status === 'queued' || j.status === 'running');
    if (active) return reply.code(409).send({ error: 'Topic research is already queued or running for this channel', job: active });
    return reply.code(201).send(o.queue.enqueue({ phase: 'research', channelId: ch.id, input: { channelId: ch.id } }));
  });

  /** Latest research job (any status) + latest successful topics for the channel page. */
  app.get<{ Params: { id: string } }>('/api/channels/:id/research', async (req, reply) => {
    const ch = o.channels.get(req.params.id);
    if (!ch) return reply.code(404).send({ error: 'Channel not found' });
    const jobs = o.jobs.list({ channelId: ch.id, phase: 'research', limit: 50 });
    return { latestJob: jobs[0] ?? null, latestSuccess: jobs.find((j) => j.status === 'succeeded') ?? null };
  });
}
