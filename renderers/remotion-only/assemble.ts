import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Script } from '../../shared/types.ts';
import type { RemotionOnlyProps, SceneSpec, Theme } from '../remotion/types.ts';
import { mixAudio } from '../ffmpeg/audio.ts';
import { withWorkDir } from '../ffmpeg/common.ts';
import type { OutputFile } from '../ffmpeg/outputs.ts';
import { DIMS, aspectSuffix, otherAspect, type Aspect } from '../ffmpeg/types.ts';
import { totalSeconds } from '../remotion/types.ts';
import { aspectFor, dimensionsFor, type AssembleContext, type AssembleResult } from '../types.ts';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const themeSchema = z.object({
  background: hex,
  foreground: hex,
  accent: hex,
  muted: hex,
  font: z.enum(['sans', 'serif', 'mono']),
});

const str = z.string().min(1).max(400);
export const sceneSpecSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('kinetic'), lines: z.array(str).min(1).max(5), emphasis: z.string().optional() }),
  z.object({ type: z.literal('bullets'), title: str, items: z.array(str).min(1).max(5) }),
  z.object({ type: z.literal('big_number'), value: z.string().min(1).max(20), label: str }),
  z.object({
    type: z.literal('bar_chart'),
    title: str,
    unit: z.string().max(8).optional(),
    bars: z.array(z.object({ label: str, value: z.coerce.number() })).min(2).max(6),
  }),
  z.object({ type: z.literal('code'), language: z.string().max(20), code: z.string().min(1).max(600) }),
  z.object({ type: z.literal('quote'), text: str, attribution: z.string().max(80).optional() }),
  z.object({ type: z.literal('flow'), title: z.string().max(80).optional(), steps: z.array(str).min(2).max(5) }),
  z.object({
    type: z.literal('comparison'),
    left: z.object({ title: str, points: z.array(str).min(1).max(4) }),
    right: z.object({ title: str, points: z.array(str).min(1).max(4) }),
  }),
]);

const composerOutput = z.object({
  theme: themeSchema.optional(),
  scenes: z.array(z.object({ n: z.coerce.number().int(), spec: z.unknown() })),
});

export const SCENE_TYPES_DOC = `- {"type":"kinetic","lines":["≤5 short lines"],"emphasis":"word to highlight"} — punchy statements, hooks
- {"type":"bullets","title":"…","items":["≤5 items"]} — lists, steps the viewer should remember
- {"type":"big_number","value":"73%","label":"…"} — one striking stat (value animates up)
- {"type":"bar_chart","title":"…","unit":"%","bars":[{"label":"…","value":12}]} — 2–6 comparable numbers
- {"type":"code","language":"ts","code":"≤ 12 short lines"} — code, commands, config (types out)
- {"type":"quote","text":"…","attribution":"…"} — a quote or key sentence
- {"type":"flow","title":"…","steps":["2–5 steps"]} — process / pipeline diagram (boxes with arrows)
- {"type":"comparison","left":{"title":"Before","points":["…"]},"right":{"title":"After","points":["…"]}} — A vs B`;

export function buildComposerPrompt(ctx: Pick<AssembleContext, 'channel' | 'script' | 'video'>, existingTheme: Theme | null): string {
  const { channel, script, video } = ctx;
  return `Design the on-screen animation for each scene of this ${video.format} video. It is fully code-rendered (no footage): pick one scene type per scene and fill in its data.

## Channel visual style
${channel.visual_style || '(not set)'}

## Theme
${existingTheme ? `Reuse exactly: ${JSON.stringify(existingTheme)}` : 'Create one from the visual style: background, foreground, accent, muted (hex #rrggbb, strong contrast; accent must pop on background) and font (sans | serif | mono).'}

## Available scene types
${SCENE_TYPES_DOC}

## Scenes
${script.scenes
  .map((s) => `### Scene ${s.n} (${s.duration_sec}s)\n- visual: ${s.visual}\n- on-screen text: ${s.on_screen_text || '—'}\n- voiceover: ${s.voiceover || '—'}`)
  .join('\n')}

## Rules
- Captions of the voiceover are burned in at the bottom automatically — don't repeat the voiceover word for word; complement it.
- Keep text short enough to read in the scene's duration. Use the channel language (${channel.language}).
- Only use numbers that appear in the script; never invent data.
- Vary scene types: avoid the same type more than twice in a row.

## Output contract
Reply with ONLY one JSON object in a \`\`\`json fenced block, nothing after it:
{"theme":{"background":"#0b1020","foreground":"#f8fafc","accent":"#22c55e","muted":"#1e293b","font":"sans"},
 "scenes":[{"n":1,"spec":{"type":"kinetic","lines":["…"]}}]}`;
}

/** Fallback when the agent's spec for a scene is missing or invalid: show the scene's on-screen text. */
export function fallbackSpec(scene: Script['scenes'][number]): SceneSpec {
  const text = scene.on_screen_text || scene.voiceover.split(/[.!?]/)[0] || `Scene ${scene.n}`;
  return { type: 'kinetic', lines: text.split(/\n|(?<=[,;:])\s+/).filter(Boolean).slice(0, 4) };
}

const DEFAULT_THEME: Theme = { background: '#0b1020', foreground: '#f8fafc', accent: '#22c55e', muted: '#1e293b', font: 'sans' };

export function parseComposer(text: string, script: Script) {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const raw = fences.length ? fences[fences.length - 1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const out = composerOutput.parse(JSON.parse(raw));
  const warnings: string[] = [];
  const byN = new Map(out.scenes.map((s) => [s.n, s.spec]));
  const specs = script.scenes.map((sc) => {
    const parsed = sceneSpecSchema.safeParse(byN.get(sc.n));
    if (parsed.success) return { n: sc.n, spec: parsed.data as SceneSpec };
    warnings.push(`Scene ${sc.n}: ${byN.has(sc.n) ? 'invalid spec' : 'no spec'} — using on-screen text`);
    return { n: sc.n, spec: fallbackSpec(sc) };
  });
  return { theme: out.theme as Theme | undefined, specs, warnings };
}

export async function assembleRemotionOnly(ctx: AssembleContext): Promise<AssembleResult> {
  const themePath = path.join(ctx.channelDir, 'remotion-theme.json');
  const existingTheme: Theme | null = fs.existsSync(themePath) ? JSON.parse(fs.readFileSync(themePath, 'utf8')) : null;

  ctx.log('info', 'Designing scenes with remotion-composer…');
  const text = await ctx.runAgent(buildComposerPrompt(ctx, existingTheme));
  const { theme: proposed, specs, warnings } = parseComposer(text, ctx.script);
  warnings.forEach((w) => ctx.log('warn', w));
  const theme = existingTheme ?? proposed ?? DEFAULT_THEME;
  if (!existingTheme) {
    fs.mkdirSync(ctx.channelDir, { recursive: true });
    fs.writeFileSync(themePath, JSON.stringify(theme, null, 2));
  }

  const { width, height } = dimensionsFor(ctx.video.format);
  const props: RemotionOnlyProps = {
    fps: 30,
    width,
    height,
    title: ctx.script.title,
    theme,
    scenes: ctx.timeline.map((slot) => ({
      n: slot.n,
      startSec: slot.startSec,
      durationSec: slot.durationSec,
      spec: specs.find((s) => s.n === slot.n)?.spec ?? { type: 'kinetic', lines: [`Scene ${slot.n}`] },
    })),
    captions: ctx.captions,
  };
  const compositionFile = path.join(ctx.renderDir, `composition.v${ctx.version}.json`);
  fs.writeFileSync(compositionFile, JSON.stringify(props, null, 2));

  const total = totalSeconds(props.scenes);
  return withWorkDir(ctx, async (work) => {
    const audio = path.join(work, 'audio.wav');
    if (ctx.musicFile) ctx.log('info', `Background music: ${path.basename(ctx.musicFile)} (ducked under the voice)`);
    await mixAudio(ctx.ff, { voice: ctx.voiceFile, out: audio, duration: total, music: ctx.musicFile, musicDb: ctx.options.musicVolumeDb });

    // Remotion lays out responsively, so the other aspect is a second render rather than a blur-pad.
    const native = aspectFor(ctx.video.format) as Aspect;
    const targets: Aspect[] = ctx.options.exportBothAspects ? [native, otherAspect(native)] : [native];
    const outputs: OutputFile[] = [];
    for (const aspect of targets) {
      const dims = DIMS[aspect];
      const silent = path.join(work, `silent.${aspectSuffix(aspect)}.mp4`);
      const file = path.join(ctx.renderDir, aspect === native ? `video.v${ctx.version}.mp4` : `video.v${ctx.version}.${aspectSuffix(aspect)}.mp4`);
      ctx.log('info', `Rendering ${aspect} (${dims.width}×${dims.height}) with Remotion…`);
      await ctx.renderComposition('RemotionOnly', { ...props, ...dims }, silent);
      await ctx.ff(['-y', '-v', 'error', '-i', silent, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', file]);
      outputs.push({ aspect, file, ...dims });
    }
    return {
      videoFile: outputs[0].file,
      outputs,
      meta: { compositionFile, width, height, theme, sceneTypes: props.scenes.map((s) => s.spec.type), warnings, music: ctx.musicFile ? path.basename(ctx.musicFile) : null },
    };
  });
}

/** Deterministic fake composer output for the mock runner. */
export function mockComposer(prompt: string): string {
  const ns = [...prompt.matchAll(/^### Scene (\d+)/gm)].map((m) => Number(m[1]));
  const scenes = ns.map((n, i) => ({
    n,
    spec:
      i === 1
        ? { type: 'bar_chart', title: 'Mock chart', unit: '%', bars: [{ label: 'Before', value: 30 }, { label: 'After', value: 80 }] }
        : i === 2
          ? { type: 'flow', title: 'How it works', steps: ['Idea', 'Script', 'Video'] }
          : { type: 'kinetic', lines: [`Mock scene ${n}`, 'big idea'], emphasis: 'big idea' },
  }));
  return '```json\n' + JSON.stringify({ theme: { background: '#101826', foreground: '#ffffff', accent: '#f59e0b', muted: '#243147', font: 'sans' }, scenes }) + '\n```';
}
