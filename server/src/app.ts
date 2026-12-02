import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import { config } from './config.ts';
import type { DB } from './db/index.ts';
import { Bus } from './jobs/bus.ts';
import { JobQueue } from './jobs/queue.ts';
import { JobRepo } from './jobs/repo.ts';
import { paths } from './paths.ts';
import { AssetInbox } from './assets/inbox.ts';
import { assetPromptsHandler, mockAssetPrompts } from './phases/assetPrompts.ts';
import { assembleHandler } from './phases/assemble.ts';
import { voiceHandler } from './phases/voice.ts';
import { qaHandler } from './phases/qa.ts';
import { mockMetadata, publishHandler } from './phases/publish.ts';
import { FolderPublisher, type Publisher } from './publish/publisher.ts';
import { RemotionService, type CompositionRenderer } from './media/remotion.ts';
import type { TtsProvider } from './media/tts.ts';
import { mockComposer } from '../../renderers/remotion-only/assemble.ts';
import { mockReview, reviewHandler } from './phases/review.ts';
import { assetRoutes } from './routes/assets.ts';
import { insightRoutes } from './routes/insights.ts';
import { StatsRepo } from './repos/stats.ts';
import { mockScript, scriptHandler } from './phases/script.ts';
import { mockTopics, topicResearchHandler } from './phases/topicResearch.ts';
import { PipelineService } from './pipeline/service.ts';
import { ArtifactRepo } from './repos/artifacts.ts';
import { VideoRepo } from './repos/videos.ts';
import { videoRoutes } from './routes/videos.ts';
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
  videoDir?: (slug: string, videoId: string) => string;
  channelDir?: (slug: string) => string;
  probe?: ConstructorParameters<typeof AssetInbox>[0]['probe'];
  compositions?: CompositionRenderer; // test override for Remotion
  tts?: (name: 'edge' | 'silent') => TtsProvider; // test override
  publisher?: Publisher;
  dataDir?: string; // artifact files are only served from under here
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
  const videos = new VideoRepo(db);
  const artifacts = new ArtifactRepo(db);
  const videoDir = o.videoDir ?? paths.video;
  const runners = {
    ...createRunners({
      'topic-researcher': mockTopics,
      'script-writer': mockScript,
      'originality-reviewer': mockReview,
      'asset-prompt-writer': mockAssetPrompts,
      'remotion-composer': mockComposer,
      'metadata-writer': mockMetadata,
    }),
    ...o.runners,
  };
  const phaseDeps = { agentsDir, settings: () => settings.get() };
  const inbox = new AssetInbox({ videos, channels, artifacts, bus, videoDir, probe: o.probe });
  const handlers = [
    topicResearchHandler({ db, researchDir: o.researchDir ?? paths.research, ...phaseDeps }),
    scriptHandler({ videos, channels, artifacts, videoDir, ...phaseDeps }),
    reviewHandler({ videos, channels, artifacts, ...phaseDeps }),
    assetPromptsHandler({ videos, channels, artifacts, inbox, videoDir, channelDir: o.channelDir ?? paths.channel, ...phaseDeps }),
    voiceHandler({ videos, channels, artifacts, videoDir, settings: () => settings.get(), tts: o.tts }),
    assembleHandler({
      videos,
      channels,
      artifacts,
      videoDir,
      channelDir: o.channelDir ?? paths.channel,
      compositions: o.compositions ?? new RemotionService(),
      ...phaseDeps,
    }),
    qaHandler({ videos, channels, artifacts, videoDir, assetStatus: (id) => inbox.status(id) }),
    publishHandler({ videos, channels, artifacts, videoDir, publisher: o.publisher ?? new FolderPublisher(), ...phaseDeps }),
  ];
  // Pipeline phases (from the state machine) that have a handler; 'research'/'review' are side phases.
  const service: PipelineService = new PipelineService({
    videos,
    channels,
    artifacts,
    jobs,
    queue: () => queue,
    videoDir,
    implementedPhases: new Set(handlers.map((h) => h.phase)),
    assetGate: (videoId) => {
      const st = inbox.status(videoId);
      if (!st.required.length) return null;
      const veo = st.required.filter((r) => r.source === 'veo').length;
      const flow = st.required.length - veo;
      const what = [veo && `${veo} Veo clip${veo > 1 ? 's' : ''}`, flow && `${flow} Flow image${flow > 1 ? 's' : ''}`].filter(Boolean).join(' + ');
      const ids = st.required.map((r) => r.id);
      const names = ids.length > 1 ? `${ids[0]}..${ids[ids.length - 1].replace('scene-', '')}` : ids[0];
      return `Drop ${what} named ${names} — ${st.ready.length}/${st.required.length} ready${st.missing.length ? `, missing ${st.missing.join(', ')}` : ''}.`;
    },
  });

  const queue = new JobQueue({
    repo: jobs,
    bus,
    logDir: o.logDir ?? paths.logs(),
    concurrency: () => settings.get().agentConcurrency,
    runner: () => runners[settings.get().runner],
    handlers,
    onEnqueued: (job) => service.onJobEnqueued(job),
    onFinished: (job) => service.onJobFinished(job),
  });

  app.addHook('onClose', async () => {
    await inbox.stop();
    await queue.shutdown();
  });

  app.get('/api/health', async () => ({ ok: true }));
  await app.register(channelRoutes, { repo: channels, channelDir: o.channelDir ?? paths.channel });
  await app.register(jobRoutes, { repo: jobs, queue, bus });
  await app.register(researchRoutes, { channels, jobs, queue });
  await app.register(videoRoutes, { service, videos, channels, artifacts, dataDir: o.dataDir, videoDir });
  await app.register(assetRoutes, { inbox, videos });
  await app.register(insightRoutes, { stats: new StatsRepo(db) });
  await app.register(settingsRoutes, { store: settings, agentsDir, onChange: () => queue.pump() });

  if (o.webDist && fs.existsSync(o.webDist)) {
    await app.register(fastifyStatic, { root: o.webDist });
    // SPA fallback for client-side routes
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }

  return { app, queue, inbox };
}
