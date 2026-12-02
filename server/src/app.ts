import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import { config } from './config.ts';
import type { DB } from './db/index.ts';
import { Bus } from './jobs/bus.ts';
import { JobQueue } from './jobs/queue.ts';
import { JobRepo } from './jobs/repo.ts';
import { paths } from './paths.ts';
import { mockTopics, topicResearchHandler } from './phases/topicResearch.ts';
import { ChannelRepo } from './repos/channels.ts';
import { channelRoutes, isZodError } from './routes/channels.ts';
import { jobRoutes } from './routes/jobs.ts';
import { researchRoutes } from './routes/research.ts';
import { settingsRoutes } from './routes/settings.ts';
import { createRunners } from './runner/index.ts';
import type { AgentRunner, RunnerKind } from './runner/types.ts';
import { SettingsStore } from './settings.ts';

export interface AppOptions {
  db: DB;
  webDist?: string; // serve the built dashboard if present
  logger?: boolean;
  runners?: Partial<Record<RunnerKind, AgentRunner>>; // test overrides
  logDir?: string;
  researchDir?: (slug: string, jobId: string) => string;
  agentsDir?: string;
}

export async function buildApp(o: AppOptions) {
  const { db } = o;
  const app = Fastify({ logger: o.logger ?? false });

  app.setErrorHandler((err, _req, reply) => {
    if (isZodError(err)) {
      return reply.code(400).send({ error: 'Validation failed', details: err.issues });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: (err as Error).message });
  });

  const channels = new ChannelRepo(db);
  const jobs = new JobRepo(db);
  const bus = new Bus();
  const settings = new SettingsStore(db);
  const agentsDir = o.agentsDir ?? config.agentsDir;
  const runners = { ...createRunners({ 'topic-researcher': mockTopics }), ...o.runners };

  const queue = new JobQueue({
    repo: jobs,
    bus,
    logDir: o.logDir ?? paths.logs(),
    concurrency: () => settings.get().agentConcurrency,
    runner: () => runners[settings.get().runner],
    handlers: [
      topicResearchHandler({
        db,
        agentsDir,
        researchDir: o.researchDir ?? paths.research,
        settings: () => settings.get(),
      }),
    ],
  });

  app.addHook('onClose', async () => queue.shutdown());

  app.get('/api/health', async () => ({ ok: true }));
  await app.register(channelRoutes, { repo: channels });
  await app.register(jobRoutes, { repo: jobs, queue, bus });
  await app.register(researchRoutes, { channels, jobs, queue });
  await app.register(settingsRoutes, { store: settings, agentsDir, onChange: () => queue.pump() });

  if (o.webDist && fs.existsSync(o.webDist)) {
    await app.register(fastifyStatic, { root: o.webDist });
    // SPA fallback for client-side routes
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }

  return { app, queue };
}
