import fs from 'node:fs';
import path from 'node:path';
import type { AssembleContext } from '../types.ts';

const DEFAULT_ACCENT = '#facc15';

/** Ready asset for an id (any accepted extension). */
export function findReady(readyDir: string, id: string): string | null {
  if (!fs.existsSync(readyDir)) return null;
  const f = fs.readdirSync(readyDir).find((x) => x.startsWith(`${id}.`));
  return f ? path.join(readyDir, f) : null;
}

/** Caption accent: the channel's Remotion theme accent if one exists, else yellow. */
export function channelAccent(channelDir: string): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(channelDir, 'remotion-theme.json'), 'utf8')).accent ?? DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

/** Scratch dir for intermediates, removed afterwards (even on failure). */
export async function withWorkDir<T>(ctx: AssembleContext, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = path.join(ctx.renderDir, `.work-v${ctx.version}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
