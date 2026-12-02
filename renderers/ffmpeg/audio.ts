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

/** A clip's own audio as 48kHz stereo wav of exactly `duration` (silence if it has none). */
export async function stereoTrack(ff: Ff, o: { file: string; out: string; duration: number; hasAudio: boolean }) {
  const src = o.hasAudio ? ['-i', o.file, '-vn'] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  await ff(['-y', '-v', 'error', ...src, '-af', 'aresample=48000,aformat=channel_layouts=stereo,apad', '-t', o.duration.toFixed(3), '-c:a', 'pcm_s16le', o.out]);
}

/** Join wav files end to end (all 48kHz stereo). */
export async function concatAudio(ff: Ff, files: string[], out: string) {
  if (files.length === 1) {
    await ff(['-y', '-v', 'error', '-i', files[0], '-c:a', 'pcm_s16le', out]);
    return;
  }
  const inputs = files.flatMap((f) => ['-i', f]);
  const graph = `${files.map((_, i) => `[${i}:a]`).join('')}concat=n=${files.length}:v=0:a=1[a]`;
  await ff(['-y', '-v', 'error', ...inputs, '-filter_complex', graph, '-map', '[a]', '-c:a', 'pcm_s16le', out]);
}
