import fs from 'node:fs';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';

export const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  json: 'application/json',
  srt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

/** Stream a file with HTTP Range support (video/audio seeking). `download` sets Content-Disposition. */
export function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, download = false) {
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
  reply.header('accept-ranges', 'bytes').header('content-type', type).header('cache-control', 'no-cache');
  if (download) reply.header('content-disposition', `attachment; filename="${path.basename(file).replace(/"/g, '')}"`);
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return reply.code(416).header('content-range', `bytes */${size}`).send();
    reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`).header('content-length', end - start + 1);
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header('content-length', size);
  return reply.send(fs.createReadStream(file));
}

/** Resolve `rel` inside `root`; null if it escapes root or doesn't exist as a file. */
export function resolveInside(root: string, rel: string): string | null {
  const base = path.resolve(root);
  const file = path.resolve(base, rel);
  if (!file.startsWith(base + path.sep) || path.basename(file).startsWith('.')) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}
