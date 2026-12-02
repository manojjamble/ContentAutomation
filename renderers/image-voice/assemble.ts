import path from 'node:path';
import { mixAudio } from '../ffmpeg/audio.ts';
import { MOTIONS, imageClip, stitch } from '../ffmpeg/clips.ts';
import { encodeOutputs } from '../ffmpeg/outputs.ts';
import type { Aspect } from '../ffmpeg/types.ts';
import { DIMS } from '../ffmpeg/types.ts';
import { aspectFor, sceneId, type AssembleContext, type AssembleResult } from '../types.ts';
import { channelAccent, findReady, withWorkDir } from '../ffmpeg/common.ts';

const FADE = 0.35;

/** Flow images → Ken Burns clips (alternating motions) → crossfades → voice + ducked music → captions → mp4(s). */
export async function assembleImageVoice(ctx: AssembleContext): Promise<AssembleResult> {
  const native = aspectFor(ctx.video.format) as Aspect;
  const { width, height } = DIMS[native];
  return withWorkDir(ctx, async (work) => {
    const clips: string[] = [];
    const motions: string[] = [];
    for (const [i, slot] of ctx.timeline.entries()) {
      const file = findReady(ctx.readyDir, sceneId(slot.n));
      if (!file) throw new Error(`Missing asset ${sceneId(slot.n)} in assets/ready`);
      const motion = MOTIONS[i % MOTIONS.length];
      const out = path.join(work, `clip-${String(i).padStart(2, '0')}.mp4`);
      const duration = slot.durationSec + (i < ctx.timeline.length - 1 ? FADE : 0);
      await imageClip(ctx.ff, { file, out, width, height, duration, motion });
      clips.push(out);
      motions.push(motion);
      ctx.log('info', `Scene ${slot.n}: ${motion}, ${slot.durationSec.toFixed(1)}s`);
    }
    const master = path.join(work, 'master.mp4');
    await stitch(ctx.ff, { clips, slots: ctx.timeline.map((t) => t.durationSec), out: master, fade: FADE, workDir: work });

    const total = ctx.timeline.reduce((a, t) => a + t.durationSec, 0);
    const audio = path.join(work, 'audio.wav');
    ctx.log('info', ctx.musicFile ? `Mixing voice + music (${path.basename(ctx.musicFile)}, ducked)` : 'Mixing voice (no music in the channel music folder)');
    await mixAudio(ctx.ff, { voice: ctx.voiceFile, out: audio, duration: total, music: ctx.musicFile, musicDb: ctx.options.musicVolumeDb });

    ctx.log('info', `Encoding ${ctx.options.exportBothAspects ? '9:16 + 16:9' : native} with burned-in captions…`);
    const outputs = await encodeOutputs(ctx.ff, {
      master,
      audio,
      native,
      both: ctx.options.exportBothAspects,
      captions: ctx.captions,
      accent: channelAccent(ctx.channelDir),
      renderDir: ctx.renderDir,
      version: ctx.version,
      workDir: work,
    });
    return { videoFile: outputs[0].file, outputs, meta: { motions, transition: `fade ${FADE}s`, music: ctx.musicFile ? path.basename(ctx.musicFile) : null } };
  });
}

