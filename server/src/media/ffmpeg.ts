import fs from 'node:fs';
import path from 'node:path';
import { bins, run } from './proc.ts';

export async function probeDuration(file: string, signal?: AbortSignal): Promise<number> {
  const out = await run(bins.ffprobe(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { signal });
  const d = Number(out.trim());
  if (!Number.isFinite(d)) throw new Error(`Could not read duration of ${file}`);
  return d;
}

export async function probeVideo(file: string): Promise<{ width: number; height: number; duration: number; hasAudio: boolean }> {
  const out = await run(bins.ffprobe(), ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file]);
  const j = JSON.parse(out);
  const v = j.streams.find((s: { codec_type: string }) => s.codec_type === 'video') ?? {};
  return { width: v.width, height: v.height, duration: Number(j.format.duration), hasAudio: j.streams.some((s: { codec_type: string }) => s.codec_type === 'audio') };
}

/** Silence of `seconds` as 48kHz mono wav. */
export function silence(out: string, seconds: number, signal?: AbortSignal) {
  return run(bins.ffmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', seconds.toFixed(3), out], { signal });
}

/**
 * Build one voice track: each scene's clip is padded with silence to exactly its slot length,
 * then all slots are concatenated (48kHz mono wav).
 */
export async function buildVoiceTrack(slots: { file: string | null; durationSec: number }[], out: string, signal?: AbortSignal) {
  const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.voice-'));
  try {
    const parts: string[] = [];
    for (const [i, s] of slots.entries()) {
      const part = path.join(tmp, `slot-${i}.wav`);
      if (s.file) {
        await run(bins.ffmpeg(), ['-y', '-v', 'error', '-i', s.file, '-af', `aresample=48000,apad`, '-ac', '1', '-t', s.durationSec.toFixed(3), part], { signal });
      } else {
        await silence(part, s.durationSec, signal);
      }
      parts.push(part);
    }
    const list = path.join(tmp, 'list.txt');
    fs.writeFileSync(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
    await run(bins.ffmpeg(), ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'pcm_s16le', out], { signal });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Mux a (silent) video with the voice track, normalising loudness to ~-14 LUFS (platform target). */
export function muxVoice(video: string, voice: string, out: string, signal?: AbortSignal) {
  return run(
    bins.ffmpeg(),
    ['-y', '-v', 'error', '-i', video, '-i', voice, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart', out],
    { signal },
  );
}
