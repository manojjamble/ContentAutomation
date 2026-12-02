import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import { updateVideoSchema, type PipelineService } from '../pipeline/service.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { resolveInside, sendFile } from './sendFile.ts';

const notesSchema = z.object({ notes: z.string().max(5000).optional() });
const rejectSchema = z.object({ notes: z.string().min(1, 'Say what should change').max(5000) });

export async function videoRoutes(
  app: FastifyInstance,
  o: {
    service: PipelineService;
    videos: VideoRepo;
    channels: ChannelRepo;
    artifacts: ArtifactRepo;
    dataDir?: string;
    videoDir: (slug: string, videoId: string) => string;
  },
) {
  const { service, videos, channels, artifacts } = o;
  const dataDir = path.resolve(o.dataDir ?? config.dataDir);

  app.get<{ Params: { id: string } }>('/api/channels/:id/videos', async (req, reply) => {
    const ch = channels.get(req.params.id);
    if (!ch) return reply.code(404).send({ error: 'Channel not found' });
    return videos.listByChannel(ch.id);
  });

  app.post<{ Params: { id: string } }>('/api/channels/:id/videos', async (req, reply) =>
    reply.code(201).send(service.createVideo(req.params.id, req.body)),
  );

  app.get('/api/needs-action', async () => service.needsAction());

  app.get<{ Params: { id: string } }>('/api/videos/:id', async (req) => service.detail(req.params.id));

  app.patch<{ Params: { id: string } }>('/api/videos/:id', async (req, reply) => {
    if (!videos.get(req.params.id)) return reply.code(404).send({ error: 'Video not found' });
    videos.update(req.params.id, updateVideoSchema.parse(req.body));
    return service.detail(req.params.id);
  });

  // Deletes the DB rows only; generated files stay on disk under data/ (delete them yourself if wanted).
  app.delete<{ Params: { id: string } }>('/api/videos/:id', async (req, reply) => {
    const v = videos.get(req.params.id);
    if (!v) return reply.code(404).send({ error: 'Video not found' });
    if (service.detail(v.id).activeJob) return reply.code(409).send({ error: 'Cancel the running job first' });
    videos.delete(v.id);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string; phase: string } }>('/api/videos/:id/phases/:phase/run', async (req, reply) =>
    reply.code(201).send(service.runPhase(req.params.id, req.params.phase, notesSchema.parse(req.body ?? {}))),
  );

  app.post<{ Params: { id: string } }>('/api/videos/:id/review', async (req, reply) =>
    reply.code(201).send(service.rerunReview(req.params.id)),
  );

  app.post<{ Params: { id: string; aid: string } }>('/api/videos/:id/artifacts/:aid/approve', async (req) =>
    service.approveArtifact(req.params.id, Number(req.params.aid)),
  );

  app.post<{ Params: { id: string; aid: string } }>('/api/videos/:id/artifacts/:aid/reject', async (req) =>
    service.rejectArtifact(req.params.id, Number(req.params.aid), rejectSchema.parse(req.body ?? {}).notes),
  );

  app.post<{ Params: { id: string } }>('/api/videos/:id/accept-qa', async (req) =>
    service.acceptQa(req.params.id, z.object({ note: z.string().min(1, 'Say why').max(500) }).parse(req.body ?? {}).note),
  );

  app.post<{ Params: { id: string } }>('/api/videos/:id/published', async (req) => {
    const url = z.string().url().max(500).optional().or(z.literal('').transform(() => undefined));
    const body = z.object({ youtube: url, instagram: url, facebook: url }).parse(req.body ?? {});
    return service.markPublished(req.params.id, Object.fromEntries(Object.entries(body).filter(([, v]) => v)));
  });

  /** Any file in the video's folder (voice, captions, renders) — Range-capable; ?download=1 to save. */
  app.get<{ Params: { id: string; '*': string }; Querystring: { download?: string } }>('/api/videos/:id/files/*', async (req, reply) => {
    const v = videos.get(req.params.id);
    const ch = v && channels.get(v.channel_id);
    if (!v || !ch) return reply.code(404).send({ error: 'Video not found' });
    const file = resolveInside(o.videoDir(ch.slug, v.id), req.params['*']);
    if (!file) return reply.code(404).send({ error: 'File not found' });
    return sendFile(req, reply, file, req.query.download === '1');
  });

  /** File contents of an artifact (JSON parsed, otherwise text). Only files under DATA_DIR are served. */
  app.get<{ Params: { id: string } }>('/api/artifacts/:id/content', async (req, reply) => {
    const a = artifacts.get(Number(req.params.id));
    if (!a) return reply.code(404).send({ error: 'Artifact not found' });
    const file = path.resolve(a.path);
    if (!file.startsWith(dataDir + path.sep)) return reply.code(403).send({ error: 'Artifact path is outside DATA_DIR' });
    if (!fs.existsSync(file)) return reply.code(410).send({ error: `File missing on disk: ${file}` });
    const text = fs.readFileSync(file, 'utf8');
    return file.endsWith('.json') ? JSON.parse(text) : { text };
  });
}
