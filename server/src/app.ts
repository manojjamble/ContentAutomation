import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import type { DB } from './db/index.ts';
import { ChannelRepo } from './repos/channels.ts';
import { channelRoutes, isZodError } from './routes/channels.ts';

export interface AppOptions {
  db: DB;
  webDist?: string; // serve the built dashboard if present
  logger?: boolean;
}

export async function buildApp({ db, webDist, logger = false }: AppOptions) {
  const app = Fastify({ logger });

  app.setErrorHandler((err, _req, reply) => {
    if (isZodError(err)) {
      return reply.code(400).send({ error: 'Validation failed', details: err.issues });
    }
    app.log.error(err);
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({ error: (err as Error).message });
  });

  app.get('/api/health', async () => ({ ok: true }));
  await app.register(channelRoutes, { repo: new ChannelRepo(db) });

  if (webDist && fs.existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
    // SPA fallback for client-side routes
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
