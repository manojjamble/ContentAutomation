import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

/** Royalty-free tracks you drop into data/channels/<slug>/music/. */
export function musicDir(channelDir: string) {
  return path.join(channelDir, 'music');
}

export function listMusic(channelDir: string): string[] {
  const dir = musicDir(channelDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => AUDIO.test(f) && !f.startsWith('.')).sort();
}

/** Deterministic pick per video, so re-renders keep the same track. */
export function pickMusic(channelDir: string, videoId: string): string | null {
  const files = listMusic(channelDir);
  if (!files.length) return null;
  const n = crypto.createHash('sha1').update(videoId).digest().readUInt32BE(0) % files.length;
  return path.join(musicDir(channelDir), files[n]);
}
