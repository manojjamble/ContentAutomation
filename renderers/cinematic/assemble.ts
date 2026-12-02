import path from 'node:path';
import { concatAudio, mixAudio, stereoTrack } from '../ffmpeg/audio.ts';
import { withBranding } from '../ffmpeg/branding.ts';
import { stitch, videoClip } from '../ffmpeg/clips.ts';
import { channelAccent, findReady, shiftCaptions, withWorkDir } from '../ffmpeg/common.ts';
import { encodeOutputs } from '../ffmpeg/outputs.ts';
import { DIMS, type Aspect } from '../ffmpeg/types.ts';
import { aspectFor, sceneId, type AssembleContext, type AssembleResult } from '../types.ts';

const FADE = 0.5;
const AMBIENT_DB = -12;

/**
 * Veo cinematic clips with crossfades, the clips' own sound as a low ambient bed, sparse TTS narration,
 * music ducked under the narration, optional intro/outro, burned-in captions.
 */
export async function assembleCinematic(ctx: AssembleContext): Promise<AssembleResult> {
  const native = aspectFor(ctx.video.format) as Aspect;
  const { width, height } = DIMS[native];
  return withWorkDir(ctx, async (work) => {
    const clips: string[] = [];
    const beds: string[] = [];
    let clipsWithSound = 0;
    for (const [i, slot] of ctx.timeline.entries()) {
      const file = findReady(ctx.readyDir, sceneId(slot.n));
      if (!file) throw new Error(`Missing clip ${sceneId(slot.n)} in assets/ready`);
      const info = await ctx.probe(file);
      const out = path.join(work, `clip-${String(i).padStart(2, '0')}.mp4`);
      await videoClip(ctx.ff, { file, out, width, height, duration: slot.durationSec + (i < ctx.timeline.length - 1 ? FADE : 0) });
      const bed = path.join(work, `bed-${String(i).padStart(2, '0')}.wav`);
      await stereoTrack(ctx.ff, { file, out: bed, duration: slot.durationSec, hasAudio: info.hasAudio });
      if (info.hasAudio) clipsWithSound++;
      clips.push(out);
      beds.push(bed);
      const held = slot.durationSec > info.duration + 0.05 ? ` (clip ${info.duration.toFixed(1)}s, last frame held for the narration)` : '';
      ctx.log('info', `Scene ${slot.n}: ${slot.durationSec.toFixed(1)}s${held}`);
    }
    const main = path.join(work, 'main.mp4');
    await stitch(ctx.ff, { clips, slots: ctx.timeline.map((t) => t.durationSec), out: main, fade: FADE, workDir: work });

    const total = ctx.timeline.reduce((a, t) => a + t.durationSec, 0);
    const ambient = path.join(work, 'ambient.wav');
    await concatAudio(ctx.ff, beds, ambient);
    const mainAudio = path.join(work, 'main.wav');
    ctx.log('info', `Mixing narration${ctx.musicFile ? ` + music (${path.basename(ctx.musicFile)}, ducked)` : ''}${clipsWithSound ? ` + ambient from ${clipsWithSound} clip(s)` : ''}`);
    await mixAudio(ctx.ff, {
      voice: ctx.voiceFile,
      out: mainAudio,
      duration: total,
      music: ctx.musicFile,
      musicDb: ctx.options.musicVolumeDb,
      ambient: clipsWithSound ? ambient : null,
      ambientDb: AMBIENT_DB,
    });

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
    return {
      videoFile: outputs[0].file,
      outputs,
      meta: { transition: `fade ${FADE}s`, ambientClips: clipsWithSound, branding: used, music: ctx.musicFile ? path.basename(ctx.musicFile) : null },
    };
  });
}
