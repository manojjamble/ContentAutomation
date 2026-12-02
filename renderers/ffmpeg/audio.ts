import type { Ff } from './types.ts';

/**
 * Final audio: voice (+ optional music ducked under the voice, + optional ambient bed),
 * loudness-normalised to ~-14 LUFS / -1.5 dBTP. Output: 48kHz wav of exactly `duration`.
 */
export async function mixAudio(
  ff: Ff,
  o: { voice: string; out: string; duration: number; music?: string | null; musicDb?: number; ambient?: string | null; ambientDb?: number },
) {
  const args = ['-y', '-v', 'error', '-i', o.voice];
  const parts: string[] = ['[0:a]aresample=48000,aformat=channel_layouts=stereo'];
  const mixIn: string[] = [];
  let idx = 1;
  if (o.music) {
    args.push('-stream_loop', '-1', '-i', o.music);
    parts[0] += ',asplit=2[voice][sc]';
    parts.push(
      `[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${o.musicDb ?? -18}dB,atrim=0:${o.duration.toFixed(3)}[mus]`,
      `[mus][sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=400[duck]`,
    );
    mixIn.push('[voice]', '[duck]');
    idx++;
  } else {
    parts[0] += '[voice]';
    mixIn.push('[voice]');
  }
  if (o.ambient) {
    args.push('-i', o.ambient);
    parts.push(`[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${o.ambientDb ?? -10}dB[amb]`);
    mixIn.push('[amb]');
  }
  parts.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`);
  await ff([...args, '-filter_complex', parts.join(';'), '-map', '[aout]', '-t', o.duration.toFixed(3), '-c:a', 'pcm_s16le', o.out]);
}
