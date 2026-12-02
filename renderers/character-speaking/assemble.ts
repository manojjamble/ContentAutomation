import path from 'node:path';
import { mixAudio } from '../ffmpeg/audio.ts';
import { withBranding } from '../ffmpeg/branding.ts';
import { stitch, videoClip } from '../ffmpeg/clips.ts';
import { channelAccent, findReady, shiftCaptions, withWorkDir } from '../ffmpeg/common.ts';
import { encodeOutputs } from '../ffmpeg/outputs.ts';
import { DIMS, type Aspect } from '../ffmpeg/types.ts';
import { aspectFor, sceneId, type AssembleContext, type AssembleResult } from '../types.ts';

/**
 * Veo dialogue clips, hard cuts (dialogue continuity), the clips' own dialogue as the voice track,
 * optional channel intro/outro (brand/intro.mp4, brand/outro.mp4), ducked music, burned-in captions.
 */
export async function assembleCharacterSpeaking(ctx: AssembleContext): Promise<AssembleResult> {
  const native = aspectFor(ctx.video.format) as Aspect;
  const { width, height } = DIMS[native];
  return withWorkDir(ctx, async (work) => {
    const clips: string[] = [];
    for (const [i, slot] of ctx.timeline.entries()) {
      const file = findReady(ctx.readyDir, sceneId(slot.n));
      if (!file) throw new Error(`Missing clip ${sceneId(slot.n)} in assets/ready`);
      const out = path.join(work, `clip-${String(i).padStart(2, '0')}.mp4`);
      await videoClip(ctx.ff, { file, out, width, height, duration: slot.durationSec });
      clips.push(out);
      ctx.log('info', `Scene ${slot.n}: ${slot.durationSec.toFixed(1)}s`);
    }
    const main = path.join(work, 'main.mp4');
    await stitch(ctx.ff, { clips, slots: ctx.timeline.map((t) => t.durationSec), out: main, fade: 0, workDir: work });
    const total = ctx.timeline.reduce((a, t) => a + t.durationSec, 0);
    const mainAudio = path.join(work, 'main.wav');
    await mixAudio(ctx.ff, { voice: ctx.voiceFile, out: mainAudio, duration: total, music: ctx.musicFile, musicDb: ctx.options.musicVolumeDb });

    // Branding: intro/outro keep their own audio; music and captions cover the main part only.
    const { master, audio, introSec, used } = await withBranding(ctx, { work, main, mainAudio, width, height });

    ctx.log('info', `Encoding ${ctx.options.exportBothAspects ? '9:16 + 16:9' : native} with burned-in captions…`);
    const outputs = await encodeOutputs(ctx.ff, {
      master,
      audio,
      native,
      both: ctx.options.exportBothAspects,
      captions: shiftCaptions(ctx.captions, introSec),
      accent: channelAccent(ctx.channelDir),
      renderDir: ctx.renderDir,
      version: ctx.version,
      workDir: work,
    });
    return { videoFile: outputs[0].file, outputs, meta: { transition: 'cut', branding: used, music: ctx.musicFile ? path.basename(ctx.musicFile) : null } };
  });
}
