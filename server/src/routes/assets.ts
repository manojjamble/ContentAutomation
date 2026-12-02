import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import type { AssetInbox } from '../assets/inbox.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { sendFile } from './sendFile.ts';

/** Keep only a plain file name (no directories, no hidden files). */
export function safeName(name: string): string | null {
  const base = path.basename(name.replace(/\\/g, '/')).trim();
  if (!base || base.startsWith('.') || base.length > 200) return null;
  return base;
}

export async function assetRoutes(app: FastifyInstance, o: { inbox: AssetInbox; videos: VideoRepo; maxUploadBytes?: number }) {
  const { inbox, videos } = o;
  await app.register(multipart, { limits: { fileSize: o.maxUploadBytes ?? 2 * 1024 ** 3, files: 50 } });

  const videoOr404 = (id: string) => {
    const v = videos.get(id);
    if (!v) throw Object.assign(new Error('Video not found'), { statusCode: 404 });
    return v;
  };

  app.get<{ Params: { id: string } }>('/api/videos/:id/assets', async (req) => inbox.status(req.params.id));

  /** Drag-and-drop upload: files land in assets/inbox, then the same validation as the folder watcher runs. */
  app.post<{ Params: { id: string } }>('/api/videos/:id/assets', async (req, reply) => {
    const video = videoOr404(req.params.id);
    const dir = inbox.dirs(video).inbox;
    fs.mkdirSync(dir, { recursive: true });
    const before = inbox.lastAssetId(video.id);
    const saved: string[] = [];
    for await (const part of req.files()) {
      const name = safeName(part.filename);
      if (!name) {
        part.file.resume();
        continue;
      }
      // Write to a hidden temp name first so the watcher never sees a half-written file.
      const tmp = path.join(dir, `.${name}.part`);
      await pipeline(part.file, fs.createWriteStream(tmp));
      if (part.file.truncated) {
        fs.unlinkSync(tmp);
        return reply.code(413).send({ error: `${name} is larger than the upload limit` });
      }
      fs.renameSync(tmp, path.join(dir, name));
      saved.push(name);
    }
    const result = await inbox.process(video.id);
    const status = inbox.status(video.id);
    return {
      saved,
      accepted: inbox.acceptedSince(video.id, before, saved),
      problems: status.inbox.filter((p) => saved.includes(p.file)),
      completed: result.completed || video.status !== inbox.videoStatus(video.id),
      status,
    };
  });

  app.post<{ Params: { id: string } }>('/api/videos/:id/assets/rescan', async (req) => {
    videoOr404(req.params.id);
    const result = await inbox.process(req.params.id);
    return { ...result, status: inbox.status(req.params.id) };
  });

  /** Remove a file that was rejected from the inbox (explicit user action). */
  app.delete<{ Params: { id: string; file: string } }>('/api/videos/:id/assets/inbox/:file', async (req, reply) => {
    const video = videoOr404(req.params.id);
    const name = safeName(req.params.file);
    const file = name && path.join(inbox.dirs(video).inbox, name);
    if (!file || !fs.existsSync(file)) return reply.code(404).send({ error: 'File not found in inbox' });
    fs.unlinkSync(file);
    return reply.code(204).send();
  });

  /** Serve a ready asset for preview, with Range support so video seeking works. */
  app.get<{ Params: { id: string; file: string } }>('/api/videos/:id/assets/ready/:file', async (req, reply) => {
    const video = videoOr404(req.params.id);
    const name = safeName(req.params.file);
    const file = name && path.join(inbox.dirs(video).ready, name);
    if (!file || !fs.existsSync(file)) return reply.code(404).send({ error: 'Asset not found' });
    return sendFile(req, reply, file);
  });
}
