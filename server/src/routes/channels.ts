import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import path from 'node:path';
import { brandClip } from '../../../renderers/ffmpeg/common.ts';
import { listMusic, musicDir } from '../media/music.ts';
import { ChannelRepo, channelInputSchema, channelPatchSchema } from '../repos/channels.ts';

export async function channelRoutes(app: FastifyInstance, opts: { repo: ChannelRepo; channelDir: (slug: string) => string }) {
  const { repo } = opts;

  app.get('/api/channels', async () => repo.list());

  app.get<{ Params: { id: string } }>('/api/channels/:id', async (req, reply) => {
    const ch = repo.get(req.params.id);
    if (!ch) return reply.code(404).send({ error: 'Channel not found' });
    return ch;
  });

  app.post('/api/channels', async (req, reply) => {
    const input = channelInputSchema.parse(req.body);
    if (repo.get(input.slug)) return reply.code(409).send({ error: `Slug "${input.slug}" already exists` });
    return reply.code(201).send(repo.create(input));
  });

  app.patch<{ Params: { id: string } }>('/api/channels/:id', async (req, reply) => {
    const patch = channelPatchSchema.parse(req.body);
    const ch = repo.get(req.params.id);
    if (!ch) return reply.code(404).send({ error: 'Channel not found' });
    if (patch.slug && patch.slug !== ch.slug && repo.get(patch.slug)) {
      return reply.code(409).send({ error: `Slug "${patch.slug}" already exists` });
    }
    return repo.update(ch.id, patch);
  });

  /** Background music folder for the channel (you drop royalty-free tracks in it). */
  app.get<{ Params: { id: string } }>('/api/channels/:id/music', async (req, reply) => {
    const ch = repo.get(req.params.id);
    if (!ch) return reply.code(404).send({ error: 'Channel not found' });
    const cdir = opts.channelDir(ch.slug);
    return {
      dir: musicDir(cdir),
      files: listMusic(cdir),
      brand: { dir: path.join(cdir, 'brand'), intro: brandClip(cdir, 'intro') ? path.basename(brandClip(cdir, 'intro')!) : null, outro: brandClip(cdir, 'outro') ? path.basename(brandClip(cdir, 'outro')!) : null },
    };
  });

  app.delete<{ Params: { id: string } }>('/api/channels/:id', async (req, reply) => {
    const ch = repo.get(req.params.id);
    if (!ch || !repo.delete(ch.id)) return reply.code(404).send({ error: 'Channel not found' });
    return reply.code(204).send();
  });
}

export function isZodError(err: unknown): err is ZodError {
  return err instanceof ZodError;
}
