import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Channel, Platform, PlatformMetadata, PublishPackage, Script, Video } from '../../../shared/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { bins, run } from '../media/proc.ts';
import { statusAfterPhase } from '../pipeline/stateMachine.ts';
import type { Publisher } from '../publish/publisher.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { extractJson, runJobAgent, type PhaseDeps } from './common.ts';
import { readJson } from './script.ts';

/** Hard platform limits (characters). Kept to long-standing, documented limits. */
export const LIMITS = { youtubeTitle: 100, youtubeDescription: 5000, instagramCaption: 2200 } as const;

interface Surface {
  platform: Platform;
  surface: string;
  aspect: '9:16' | '16:9';
  hasTitle: boolean;
}

export function surfacesFor(ch: Pick<Channel, 'platforms'>, v: Pick<Video, 'format'>): Surface[] {
  const short = v.format === 'short';
  const all: Record<Platform, Surface> = {
    youtube: { platform: 'youtube', surface: short ? 'YouTube Shorts' : 'YouTube', aspect: short ? '9:16' : '16:9', hasTitle: true },
    instagram: { platform: 'instagram', surface: 'Instagram Reels', aspect: '9:16', hasTitle: false },
    facebook: { platform: 'facebook', surface: short ? 'Facebook Reels' : 'Facebook video', aspect: short ? '9:16' : '16:9', hasTitle: !short },
  };
  return (ch.platforms.length ? ch.platforms : (['youtube'] as Platform[])).map((p) => all[p]);
}

const outputSchema = z.object({
  platforms: z.array(
    z.object({
      platform: z.enum(['youtube', 'instagram', 'facebook']),
      title: z.string().default(''),
      description: z.string().min(1),
      hashtags: z.array(z.string()).default([]),
      tags: z.array(z.string()).default([]),
    }),
  ),
});

export function buildMetadataPrompt(ch: Channel, v: Video, script: Script, surfaces: Surface[], pastTitles: string[]): string {
  return `Write upload copy for this finished video, one entry per platform below.

## Channel
- ${ch.name} — ${ch.niche}
- Language: ${ch.language}

## Brand voice
${ch.brand_voice || '(not set)'}

## The video (${v.format}, ~${script.duration_sec}s)
- Title idea: ${script.title}
- Hook: ${script.hook}
- What it says: ${script.scenes.map((s) => s.voiceover).filter(Boolean).join(' ')}
- CTA in the video: ${script.cta || '—'}

## Previous titles on this channel (don't echo them)
${pastTitles.length ? pastTitles.map((t) => `- ${t}`).join('\n') : '(none yet)'}

## Platforms
${surfaces
  .map((s) =>
    s.platform === 'youtube'
      ? `- youtube → ${s.surface}: title ≤ ${LIMITS.youtubeTitle} chars, description ≤ ${LIMITS.youtubeDescription} chars, 3–6 hashtags, 5–15 tags (search phrases)`
      : s.platform === 'instagram'
        ? `- instagram → ${s.surface}: no title (""), caption ≤ ${LIMITS.instagramCaption} chars incl. hashtags, first line is the hook, 3–8 hashtags`
        : `- facebook → ${s.surface}: ${s.hasTitle ? 'title ≤ 100 chars' : 'no title ("")'}, caption 1–3 short paragraphs, 0–3 hashtags`,
  )
  .join('\n')}

## Output contract
Reply with ONLY one JSON object in a \`\`\`json fenced block, nothing after it:
{"platforms":[{"platform":"youtube","title":"…","description":"…","hashtags":["noHashSign"],"tags":["search phrase"]}]}
Every platform listed above must appear exactly once. Copy must differ per platform.`;
}

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n - 1) > n * 0.6 ? s.lastIndexOf(' ', n - 1) : n - 1).trimEnd() + '…');
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 50) || 'video';

/** Validate/repair agent output against limits; returns warnings for anything changed. */
export function finalizeMetadata(raw: z.infer<typeof outputSchema>, surfaces: Surface[], files: Record<string, string>) {
  const warnings: string[] = [];
  const out: PlatformMetadata[] = surfaces.map((s) => {
    const m = raw.platforms.find((p) => p.platform === s.platform);
    if (!m) throw new Error(`metadata-writer didn't write copy for ${s.platform}`);
    let title = s.hasTitle ? m.title.trim() : '';
    let description = m.description.trim();
    const hashtags = [...new Set(m.hashtags.map((h) => h.replace(/^#/, '').replace(/\s+/g, '')).filter(Boolean))];
    if (s.platform === 'youtube' && title.length > LIMITS.youtubeTitle) {
      title = clip(title, LIMITS.youtubeTitle);
      warnings.push(`YouTube title shortened to ${LIMITS.youtubeTitle} chars`);
    }
    if (s.platform === 'youtube' && description.length > LIMITS.youtubeDescription) {
      description = clip(description, LIMITS.youtubeDescription);
      warnings.push('YouTube description shortened');
    }
    if (s.platform === 'instagram') {
      const tagText = hashtags.map((h) => `#${h}`).join(' ');
      const room = LIMITS.instagramCaption - tagText.length - 2;
      if (description.length > room) {
        description = clip(description, room);
        warnings.push('Instagram caption shortened to fit 2,200 chars with hashtags');
      }
    }
    if (s.hasTitle && !title) warnings.push(`${s.surface}: empty title`);
    return { platform: s.platform, surface: s.surface, title, description, hashtags, tags: s.platform === 'youtube' ? m.tags : [], file: files[s.aspect] };
  });
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++)
      if (out[i].description === out[j].description) warnings.push(`${out[i].surface} and ${out[j].surface} have identical copy`);
  return { platforms: out, warnings };
}

export function pasteText(m: PlatformMetadata): string {
  const tags = m.hashtags.map((h) => `#${h}`).join(' ');
  return [
    `# ${m.surface}`,
    m.title ? `\nTITLE\n${m.title}` : '',
    `\n${m.platform === 'youtube' ? 'DESCRIPTION' : 'CAPTION'}\n${m.description}${tags ? `\n\n${tags}` : ''}`,
    m.tags.length ? `\nTAGS\n${m.tags.join(', ')}` : '',
    `\nFILE\n${m.file}\n`,
  ].join('\n');
}

interface Deps extends PhaseDeps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  videoDir: (slug: string, videoId: string) => string;
  publisher: Publisher;
}

export function publishHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'publish',
    agent: 'metadata-writer',
    async execute(ctx) {
      const { job, emit, signal } = ctx;
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const render = deps.artifacts.latest(video.id, 'render');
      const scriptArt = deps.artifacts.approved(video.id, 'script');
      if (!render || !scriptArt) throw new Error('Needs a render and an approved script');
      const script = readJson<Script>(scriptArt.path);
      const renderDir = path.dirname(render.path);
      const outs = (render.meta.outputs as { aspect: '9:16' | '16:9'; file: string }[] | undefined) ?? [];
      const surfaces = surfacesFor(ch, video);

      const version = deps.artifacts.nextVersion(video.id, 'metadata');
      const dir = path.join(deps.videoDir(ch.slug, video.id), 'publish', `v${version}`);
      fs.mkdirSync(dir, { recursive: true });

      // Video files: one per aspect actually needed; fall back to the primary render if an aspect wasn't exported.
      const base = `${new Date().toISOString().slice(0, 10)}-${slug(video.title || script.title)}`;
      const files: Record<string, string> = {};
      for (const aspect of [...new Set(surfaces.map((s) => s.aspect))]) {
        const src = outs.find((o) => o.aspect === aspect) ?? outs[0] ?? { aspect, file: path.basename(render.path) };
        if (src.aspect !== aspect) emit({ type: 'log', level: 'warn', message: `No ${aspect} export — using ${src.aspect} for ${aspect} platforms (enable "export both aspects")` });
        const name = `${base}.${src.aspect.replace(':', 'x')}.mp4`;
        const dest = path.join(dir, name);
        if (!fs.existsSync(dest)) {
          try {
            fs.linkSync(path.join(renderDir, src.file), dest); // hard link: no extra disk space
          } catch {
            fs.copyFileSync(path.join(renderDir, src.file), dest);
          }
        }
        files[aspect] = name;
      }

      // Copy from the agent, checked against limits.
      const pastTitles = deps.videos
        .listByChannel(ch.id)
        .filter((v) => v.id !== video.id && v.status === 'PUBLISHED')
        .slice(0, 20)
        .map((v) => v.title);
      const res = await runJobAgent(ctx, deps, buildMetadataPrompt(ch, video, script, surfaces, pastTitles), dir);
      const { platforms, warnings } = finalizeMetadata(extractJson(res.text, outputSchema, 'metadata'), surfaces, files);
      warnings.forEach((w) => emit({ type: 'log', level: 'warn', message: w }));
      for (const m of platforms) fs.writeFileSync(path.join(dir, `${m.platform}.txt`), pasteText(m));

      // Captions (YouTube accepts .srt uploads) and a thumbnail frame from the hook.
      const captionsArt = deps.artifacts.get(Number(render.meta.captionsArtifactId));
      const srt = captionsArt?.path.replace(/\.json$/, '.srt');
      let captions: string | null = null;
      if (srt && fs.existsSync(srt)) {
        captions = `${base}.srt`;
        fs.copyFileSync(srt, path.join(dir, captions));
      }
      let thumbnail: string | null = 'thumbnail.jpg';
      try {
        await run(bins.ffmpeg(), ['-y', '-v', 'error', '-ss', '1.0', '-i', path.join(renderDir, outs[0]?.file ?? path.basename(render.path)), '-frames:v', '1', '-q:v', '2', path.join(dir, thumbnail)], { signal });
      } catch {
        thumbnail = null;
      }

      const pkg: PublishPackage = { dir, version, platforms, files: Object.values(files), thumbnail, captions };
      const metaFile = path.join(dir, 'metadata.json');
      fs.writeFileSync(metaFile, JSON.stringify(pkg, null, 2));
      deps.artifacts.add({ videoId: video.id, kind: 'metadata', path: metaFile, version, meta: { dir, warnings, renderArtifactId: render.id, publisher: deps.publisher.name } });
      const pub = await deps.publisher.publish(pkg, video);
      deps.videos.update(video.id, { status: statusAfterPhase('publish') });
      emit({ type: 'log', level: 'info', message: pub.note });
      return { result: { dir, platforms: platforms.map((p) => p.platform) }, costUsd: res.costUsd };
    },
  };
}

export function mockMetadata(prompt: string): string {
  const plats = [...prompt.matchAll(/^- (youtube|instagram|facebook) → ([^:]+):/gm)].map((m) => [m[1], m[2]]);
  return (
    '```json\n' +
    JSON.stringify({
      platforms: plats.map(([p, surface]) => ({
        platform: p,
        title: p === 'instagram' ? '' : `Mock ${surface} title`,
        description: `Mock ${surface} copy — written for ${p}.`,
        hashtags: ['history', `${p}tips`],
        tags: p === 'youtube' ? ['mock tag', 'history short'] : [],
      })),
    }) +
    '\n```'
  );
}
