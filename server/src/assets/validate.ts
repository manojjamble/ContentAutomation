import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { RequiredAsset } from '../../../shared/types.ts';

export type Sniffed = 'mp4' | 'mov' | 'webm' | 'png' | 'jpg' | 'webp';

const EXT_ALIASES: Record<string, string> = { jpeg: 'jpg', m4v: 'mp4' };
const KIND_OF: Record<Sniffed, RequiredAsset['kind']> = { mp4: 'video', mov: 'video', webm: 'video', png: 'image', jpg: 'image', webp: 'image' };

/** Identify a file by its first bytes (don't trust the extension). */
export function sniff(head: Buffer): Sniffed | null {
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  if (head.length >= 12) {
    const box = head.toString('ascii', 4, 8);
    if (box === 'ftyp') return head.toString('ascii', 8, 10) === 'qt' ? 'mov' : 'mp4';
    if (['moov', 'mdat', 'wide', 'free'].includes(box)) return 'mov';
  }
  return null;
}

/** "Scene_1.MP4", "scene 01.mp4", "SCENE-01.mp4" → { id: "scene-01", ext: "mp4" }. */
export function parseAssetName(file: string): { id: string; ext: string } | null {
  const base = path.basename(file);
  const m = base.match(/^scene[\s_-]*0*(\d{1,3})\.([a-z0-9]+)$/i);
  if (!m) return null;
  const ext = m[2].toLowerCase();
  return { id: `scene-${String(Number(m[1])).padStart(2, '0')}`, ext: EXT_ALIASES[ext] ?? ext };
}

export function expectedNames(required: RequiredAsset[]): string {
  if (!required.length) return 'no files';
  const exts = [...new Set(required.flatMap((r) => r.extensions))].join('/');
  const ids = required.map((r) => r.id);
  return ids.length > 2 ? `${ids[0]}…${ids[ids.length - 1].replace('scene-', '')}.${exts}` : `${ids.join(', ')} (.${exts})`;
}

export type Validation =
  | { ok: true; asset: RequiredAsset; canonical: string; sniffed: Sniffed }
  | { ok: false; error: string };

/** Pure-ish check of one inbox file against the plan (reads only the first bytes). */
export function validateAssetFile(file: string, required: RequiredAsset[]): Validation {
  const name = path.basename(file);
  const parsed = parseAssetName(name);
  if (!parsed) return { ok: false, error: `Unexpected name. Expected ${expectedNames(required)}` };
  const asset = required.find((r) => r.id === parsed.id);
  if (!asset) return { ok: false, error: `${parsed.id} isn't in the plan (expected ${expectedNames(required)})` };
  if (!asset.extensions.includes(parsed.ext)) {
    return { ok: false, error: `${parsed.id} must be ${asset.kind === 'video' ? 'a video' : 'an image'} (.${asset.extensions.join('/.')})` };
  }
  const stat = fs.statSync(file);
  if (stat.size === 0) return { ok: false, error: 'File is empty' };
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(16);
  try {
    fs.readSync(fd, head, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  const sniffed = sniff(head);
  if (!sniffed) return { ok: false, error: `Not a recognised ${asset.kind} file (content doesn't match .${parsed.ext})` };
  if (KIND_OF[sniffed] !== asset.kind) return { ok: false, error: `${parsed.id} should be ${asset.kind === 'video' ? 'a video' : 'an image'}, got a ${KIND_OF[sniffed]} file` };
  return { ok: true, asset, canonical: `${asset.id}.${sniffed}`, sniffed };
}

export interface ProbeInfo {
  width?: number;
  height?: number;
  duration?: number;
}

/** Optional ffprobe for dimensions/duration. Resolves null when ffprobe isn't available. */
export function probe(file: string, bin = process.env.FFPROBE_BIN || 'ffprobe'): Promise<ProbeInfo | null> {
  return new Promise((resolve) => {
    execFile(
      bin,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
      { timeout: 15000 },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          const j = JSON.parse(stdout);
          const st = j.streams?.[0] ?? {};
          const d = Number(j.format?.duration);
          resolve({ width: st.width, height: st.height, duration: Number.isFinite(d) ? d : undefined });
        } catch {
          resolve(null);
        }
      },
    );
  });
}

/** Non-blocking warnings: wrong orientation, clip shorter than planned. */
export function probeWarnings(info: ProbeInfo | null, asset: RequiredAsset): string[] {
  if (!info?.width || !info.height) return [];
  const w: string[] = [];
  const portrait = info.height > info.width;
  if (asset.aspect === '9:16' && !portrait) w.push(`Expected vertical 9:16, file is ${info.width}×${info.height}`);
  if (asset.aspect === '16:9' && portrait) w.push(`Expected horizontal 16:9, file is ${info.width}×${info.height}`);
  if (asset.kind === 'video' && info.duration !== undefined && info.duration + 0.5 < asset.duration_sec) {
    w.push(`Clip is ${info.duration.toFixed(1)}s, planned ${asset.duration_sec}s (it will be held/looped)`);
  }
  return w;
}
