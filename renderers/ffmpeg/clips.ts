import { FPS, X264, type Ff } from './types.ts';

export const MOTIONS = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'] as const;
export type Motion = (typeof MOTIONS)[number];

/** zoompan expressions; `on` = output frame number, `N` = total frames. Smooth because the source is pre-upscaled 3×. */
export function kenBurns(motion: Motion, frames: number, w: number, h: number): string {
  const p = `(on/${Math.max(1, frames - 1)})`;
  const center = `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  const expr: Record<Motion, string> = {
    'zoom-in': `z='1+0.12*${p}':${center}`,
    'zoom-out': `z='1.12-0.12*${p}':${center}`,
    'pan-right': `z='1.12':x='(iw-iw/zoom)*${p}':y='ih/2-(ih/zoom/2)'`,
    'pan-left': `z='1.12':x='(iw-iw/zoom)*(1-${p})':y='ih/2-(ih/zoom/2)'`,
  };
  return `scale=${w * 3}:${h * 3}:force_original_aspect_ratio=increase,crop=${w * 3}:${h * 3},zoompan=${expr[motion]}:d=${frames}:s=${w}x${h}:fps=${FPS},setsar=1`;
}

/** Still image → animated clip of exactly `duration` seconds. */
export async function imageClip(ff: Ff, o: { file: string; out: string; width: number; height: number; duration: number; motion: Motion }) {
  const frames = Math.max(1, Math.round(o.duration * FPS));
  await ff(['-y', '-v', 'error', '-i', o.file, '-vf', kenBurns(o.motion, frames, o.width, o.height), '-frames:v', String(frames), ...X264, '-an', o.out]);
}

/** Video clip → cover-cropped to the frame, 30fps, exactly `duration` (holds the last frame if short). Audio dropped. */
export async function videoClip(ff: Ff, o: { file: string; out: string; width: number; height: number; duration: number }) {
  const vf = `scale=${o.width}:${o.height}:force_original_aspect_ratio=increase,crop=${o.width}:${o.height},fps=${FPS},setsar=1,tpad=stop_mode=clone:stop_duration=${o.duration.toFixed(3)}`;
  await ff(['-y', '-v', 'error', '-i', o.file, '-vf', vf, '-t', o.duration.toFixed(3), ...X264, '-an', o.out]);
}

/** Extract a clip's audio as 48kHz mono wav padded/trimmed to `duration`; silence if it has none. */
export async function clipAudio(ff: Ff, o: { file: string; out: string; duration: number; hasAudio: boolean }) {
  if (o.hasAudio) {
    await ff(['-y', '-v', 'error', '-i', o.file, '-vn', '-af', 'aresample=48000,apad', '-ac', '1', '-t', o.duration.toFixed(3), o.out]);
  } else {
    await ff(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', o.duration.toFixed(3), o.out]);
  }
}

/**
 * Join scene clips. With a crossfade, clip i (all but the last) must be `slot_i + fade` long; each fade starts
 * exactly at the scene boundary, so total length = sum of slots and the voice timeline stays aligned.
 */
export async function stitch(ff: Ff, o: { clips: string[]; slots: number[]; out: string; fade: number; workDir: string }) {
  if (o.clips.length === 1 || o.fade <= 0) {
    const list = `${o.workDir}/concat.txt`;
    const { writeFileSync } = await import('node:fs');
    writeFileSync(list, o.clips.map((c) => `file '${c.replace(/'/g, "'\\''")}'`).join('\n'));
    await ff(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', o.out]);
    return;
  }
  const inputs = o.clips.flatMap((c) => ['-i', c]);
  let graph = '';
  let prev = '[0:v]';
  let offset = 0;
  for (let i = 1; i < o.clips.length; i++) {
    offset += o.slots[i - 1];
    const label = i === o.clips.length - 1 ? '[vout]' : `[x${i}]`;
    graph += `${prev}[${i}:v]xfade=transition=fade:duration=${o.fade}:offset=${offset.toFixed(3)}${label};`;
    prev = label;
  }
  await ff(['-y', '-v', 'error', ...inputs, '-filter_complex', graph.slice(0, -1), '-map', '[vout]', ...X264, o.out]);
}
