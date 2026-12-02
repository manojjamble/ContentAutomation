import path from 'node:path';
import type { AssembleContext } from '../types.ts';
import { concatAudio, stereoTrack } from './audio.ts';
import { stitch, videoClip } from './clips.ts';
import { brandClip } from './common.ts';

/**
 * Wrap the main part with the channel's optional intro/outro (each keeps its own audio).
 * Returns the joined master video + audio and the intro length (to shift captions).
 */
export async function withBranding(
  ctx: AssembleContext,
  o: { work: string; main: string; mainAudio: string; width: number; height: number },
): Promise<{ master: string; audio: string; introSec: number; used: string[] }> {
  const videoParts: string[] = [];
  const audioParts: string[] = [];
  const used: string[] = [];
  let introSec = 0;
  for (const which of ['intro', 'main', 'outro'] as const) {
    if (which === 'main') {
      videoParts.push(o.main);
      audioParts.push(o.mainAudio);
      continue;
    }
    const src = brandClip(ctx.channelDir, which);
    if (!src) continue;
    const info = await ctx.probe(src);
    const v = path.join(o.work, `${which}.mp4`);
    const a = path.join(o.work, `${which}.wav`);
    await videoClip(ctx.ff, { file: src, out: v, width: o.width, height: o.height, duration: info.duration });
    await stereoTrack(ctx.ff, { file: src, out: a, duration: info.duration, hasAudio: info.hasAudio });
    videoParts.push(v);
    audioParts.push(a);
    if (which === 'intro') introSec = info.duration;
    used.push(`${which} ${info.duration.toFixed(1)}s`);
  }
  if (used.length) ctx.log('info', `Branding: ${used.join(', ')}`);
  if (videoParts.length === 1) return { master: o.main, audio: o.mainAudio, introSec: 0, used };
  const master = path.join(o.work, 'master.mp4');
  const audio = path.join(o.work, 'audio.wav');
  await stitch(ctx.ff, { clips: videoParts, slots: [], out: master, fade: 0, workDir: o.work });
  await concatAudio(ctx.ff, audioParts, audio);
  return { master, audio, introSec, used };
}
