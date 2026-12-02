import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { StatsRepo } from '../repos/stats.ts';

export async function insightRoutes(app: FastifyInstance, o: { stats: StatsRepo }) {
  app.get<{ Querystring: { days?: string } }>('/api/stats', async (req) => {
    const days = z.coerce.number().int().min(1).max(365).catch(14).parse(req.query.days ?? 14);
    return o.stats.summary(days);
  });
  app.get('/api/schedule', async () => o.stats.schedule());
}
