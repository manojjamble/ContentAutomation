import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AssetPrompt, AssetPromptsDoc, Channel, RequiredAsset, Script, StyleSheet, Video } from '../../../shared/types.ts';
import { getRenderer } from '../../../renderers/index.ts';
import type { AssetInbox } from '../assets/inbox.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { applyHumanAction, statusAfterPhase } from '../pipeline/stateMachine.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { extractJson, runJobAgent, type PhaseDeps } from './common.ts';
import { readJson } from './script.ts';

const styleSheetSchema = z.object({
  look: z.string().min(1),
  palette: z.string().optional(),
  characters: z.array(z.object({ name: z.string().min(1), description: z.string().min(1) })).default([]),
});
export const assetPromptsSchema = z.object({
  style_sheet: styleSheetSchema,
  prompts: z
    .array(
      z.object({
        asset_id: z.string().min(1),
        prompt: z.string().min(1),
        negative_prompt: z.string().optional(),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

const SOURCE_GUIDE = {
  veo: 'Veo video prompt: subject + action, setting, camera (shot size, lens, movement), lighting, style, mood, and audio (ambient sound; for dialogue write the exact spoken line in quotes with who says it). One continuous shot, no cuts.',
  flow: 'Flow image prompt: composition and framing, subject, setting, lighting, style, colour palette. A single still frame that survives a slow zoom/pan. No text, letters or captions in the image.',
};

export function buildAssetPromptsPrompt(ch: Channel, v: Video, script: Script, required: RequiredAsset[], existing: StyleSheet | null): string {
  const scenes = new Map(script.scenes.map((s) => [s.n, s]));
  return `Write generation prompts for every asset this video needs.

## Channel
- Name: ${ch.name}
- Niche: ${ch.niche}
- Video type: ${v.video_type}, format ${v.format}

## Visual style (channel)
${ch.visual_style || '(not set)'}

## Channel style sheet
${
  existing
    ? `Reuse this EXACTLY (same character descriptions, same look). You may only ADD new recurring characters.\n\`\`\`json\n${JSON.stringify(existing, null, 2)}\n\`\`\``
    : 'None yet. Create one from the visual style: a "look" paragraph (medium, rendering style, lighting, lens, texture), a palette, and a precise description of every recurring character (age, build, face, hair, clothing, distinguishing details). It will be reused for every future video on this channel.'
}

## Required assets (write exactly one prompt per id)
${required
  .map((r) => {
    const sc = scenes.get(r.scene);
    return `- ${r.id} (${r.source === 'veo' ? 'Veo clip' : 'Flow image'}, ${r.kind === 'video' ? `${r.duration_sec}s, ` : ''}${r.aspect})
  visual: ${sc?.visual ?? r.description}
  voiceover/dialogue: ${sc?.voiceover || '—'}
  on-screen text (added later, keep space for it): ${sc?.on_screen_text || '—'}`;
  })
  .join('\n')}

## Prompt rules
- ${required.some((r) => r.source === 'veo') ? SOURCE_GUIDE.veo : SOURCE_GUIDE.flow}
- Every prompt must be self-contained: the generator has no memory, so restate the look and the full description of any character that appears, word for word from the style sheet.
- State the aspect ratio (${required[0]?.aspect ?? '9:16'}) in every prompt.

## Output contract
Reply with ONLY one JSON object in a \`\`\`json fenced block, nothing after it:
{"style_sheet":{"look":"…","palette":"…","characters":[{"name":"…","description":"…"}]},
 "prompts":[{"asset_id":"${required[0]?.id ?? 'scene-01'}","prompt":"…","negative_prompt":"optional","notes":"optional tip for the human generating it"}]}`;
}

export function renderPromptsMarkdown(doc: AssetPromptsDoc, version: number): string {
  const sheet = doc.style_sheet;
  return `# Asset prompts v${version} (script v${doc.scriptVersion})

## Style sheet
**Look:** ${sheet.look}
${sheet.palette ? `\n**Palette:** ${sheet.palette}\n` : ''}
${sheet.characters.map((c) => `- **${c.name}:** ${c.description}`).join('\n')}

${doc.assets
  .map(
    (a) =>
      `## ${a.id}.${a.kind === 'video' ? 'mp4' : 'png'} — ${a.source === 'veo' ? 'Veo clip' : 'Flow image'}${a.kind === 'video' ? `, ${a.duration_sec}s` : ''}, ${a.aspect}\n\n${a.prompt}\n${a.negative_prompt ? `\n_Negative:_ ${a.negative_prompt}\n` : ''}${a.notes ? `\n_Note:_ ${a.notes}\n` : ''}`,
  )
  .join('\n')}`;
}

interface Deps extends PhaseDeps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  inbox: AssetInbox;
  videoDir: (slug: string, videoId: string) => string;
  channelDir: (slug: string) => string;
}

export function assetPromptsHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'asset_prompts',
    agent: 'asset-prompt-writer',
    async execute(ctx) {
      const { job, emit } = ctx;
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const scriptArt = deps.artifacts.approved(video.id, 'script');
      if (!scriptArt) throw new Error('No approved script — approve a script version first');
      const script = readJson<Script>(scriptArt.path);
      const required = getRenderer(video.video_type).plan({ script, format: video.format });

      const assetsDir = path.join(deps.videoDir(ch.slug, video.id), 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const version = deps.artifacts.nextVersion(video.id, 'asset_prompts');
      const docPath = path.join(assetsDir, `prompts.v${version}.json`);
      const sheetPath = path.join(deps.channelDir(ch.slug), 'style-sheet.json');
      const existing: StyleSheet | null = fs.existsSync(sheetPath) ? readJson(sheetPath) : null;

      let doc: AssetPromptsDoc;
      let costUsd: number | undefined;
      if (!required.length) {
        emit({ type: 'log', level: 'info', message: `${video.video_type} needs no human assets — skipping the asset gate` });
        doc = { scriptArtifactId: scriptArt.id, scriptVersion: scriptArt.version, style_sheet: existing ?? { look: '', characters: [] }, assets: [] };
      } else {
        const prompt = buildAssetPromptsPrompt(ch, video, script, required, existing);
        fs.writeFileSync(path.join(assetsDir, `prompt-request.v${version}.md`), prompt);
        const res = await runJobAgent(ctx, deps, prompt, assetsDir);
        costUsd = res.costUsd;
        const out = extractJson(res.text, assetPromptsSchema, 'asset prompts');
        const byId = new Map(out.prompts.map((p) => [p.asset_id.trim().toLowerCase(), p]));
        const missing = required.filter((r) => !byId.has(r.id)).map((r) => r.id);
        if (missing.length) throw new Error(`Agent didn't write prompts for: ${missing.join(', ')}`);
        const assets: AssetPrompt[] = required.map((r) => {
          const p = byId.get(r.id)!;
          return { ...r, prompt: p.prompt, negative_prompt: p.negative_prompt, notes: p.notes };
        });
        doc = { scriptArtifactId: scriptArt.id, scriptVersion: scriptArt.version, style_sheet: out.style_sheet, assets };

        // Channel style sheet: keep it consistent across videos; archive the old one when it changes.
        fs.mkdirSync(path.dirname(sheetPath), { recursive: true });
        if (existing && JSON.stringify(existing) !== JSON.stringify(out.style_sheet)) {
          fs.renameSync(sheetPath, sheetPath.replace(/\.json$/, `.${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
          emit({ type: 'log', level: 'warn', message: 'Channel style sheet changed (previous version archived)' });
        }
        fs.writeFileSync(sheetPath, JSON.stringify(out.style_sheet, null, 2));

        // Numbered, copy-ready prompt files.
        const promptsDir = path.join(assetsDir, `prompts.v${version}`);
        fs.mkdirSync(promptsDir, { recursive: true });
        for (const a of assets) {
          fs.writeFileSync(path.join(promptsDir, `${a.id}.${a.source}.txt`), a.prompt + (a.negative_prompt ? `\n\nNegative: ${a.negative_prompt}` : '') + '\n');
        }
      }

      fs.writeFileSync(docPath, JSON.stringify(doc, null, 2));
      fs.writeFileSync(path.join(assetsDir, `prompts.v${version}.md`), renderPromptsMarkdown(doc, version));
      const artifact = deps.artifacts.add({
        videoId: video.id,
        kind: 'asset_prompts',
        path: docPath,
        version,
        meta: { scriptVersion: scriptArt.version, assets: doc.assets.length, jobId: job.id },
      });

      // ASSET_PROMPTS_READY is a pass-through: open the asset gate right away (or skip it entirely).
      let status = statusAfterPhase('asset_prompts');
      status = required.length ? applyHumanAction('request_assets', status) : 'ASSETS_READY';
      deps.videos.update(video.id, { status });
      if (required.length) {
        const r = await deps.inbox.process(video.id); // files may already be waiting (re-runs)
        if (r.accepted.length) emit({ type: 'log', level: 'info', message: `Accepted ${r.accepted.length} file(s) already in the inbox` });
      }
      emit({ type: 'log', level: 'info', message: `Saved asset prompts v${version} (${doc.assets.length} assets)` });
      return { result: { artifactId: artifact.id, version, assets: doc.assets.length }, costUsd };
    },
  };
}

export function mockAssetPrompts(prompt: string): string {
  const ids = [...prompt.matchAll(/^- (scene-\d+) \(/gm)].map((m) => m[1]);
  return (
    '```json\n' +
    JSON.stringify({
      style_sheet: { look: 'Mock look: painterly, warm sepia, soft rim light', palette: 'sepia, teal', characters: [{ name: 'Narrator', description: 'Mock character' }] },
      prompts: ids.map((id) => ({ asset_id: id, prompt: `Mock prompt for ${id}, 9:16, painterly sepia.`, notes: 'mock' })),
    }) +
    '\n```'
  );
}
