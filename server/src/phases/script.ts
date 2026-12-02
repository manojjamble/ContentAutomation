import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Channel, OriginalityReview, Script, Video } from '../../../shared/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { statusAfterPhase } from '../pipeline/stateMachine.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { extractJson, runJobAgent, type PhaseDeps } from './common.ts';

export const sceneSchema = z.object({
  n: z.coerce.number().int(),
  duration_sec: z.coerce.number().positive(),
  visual: z.string().min(1),
  on_screen_text: z.string().default(''),
  voiceover: z.string().default(''),
});
export const scriptSchema = z.object({
  title: z.string().min(1),
  hook: z.string().min(1),
  format: z.enum(['short', 'long']),
  duration_sec: z.coerce.number().positive(),
  retention_beats: z.array(z.string()).default([]),
  scenes: z.array(sceneSchema).min(1),
  cta: z.string().default(''),
});

const TYPE_GUIDE: Record<Video['video_type'], string> = {
  'image-voice':
    'Each scene is ONE still image (generated in Flow) animated with a slow zoom/pan, under continuous voiceover. `visual` = a precise image description. Every scene needs voiceover.',
  'character-speaking':
    'Scenes are Veo dialogue clips of the channel\'s recurring character(s). `voiceover` = the spoken line, prefixed with the speaker name ("NANI: …"). Keep each line speakable in ≤ 8 seconds (one Veo clip). `visual` = framing, action and expression.',
  cinematic:
    'Scenes are Veo cinematic clips of 4–8 seconds driven by music and transitions; voiceover is sparse or empty. `visual` = shot description (subject, camera move, lighting, mood).',
  'remotion-only':
    'Scenes are code-rendered animations: kinetic text, charts, diagrams, code snippets. `visual` = exactly what animates on screen (elements, data, motion). Every scene needs voiceover.',
};

const FORMAT_GUIDE: Record<Video['format'], string> = {
  short: 'Short (YouTube Shorts / Reels): 30–60 seconds total, vertical 9:16, 5–10 scenes. Hook lands in the first 2 seconds.',
  long: 'Long-form YouTube: 4–8 minutes, horizontal 16:9, chaptered scenes. Hook and promise in the first 10 seconds.',
};

export function renderScriptMarkdown(s: Script, version: number): string {
  const scenes = s.scenes
    .map(
      (sc) =>
        `### Scene ${sc.n} · ${sc.duration_sec}s\n- **Visual:** ${sc.visual}\n- **On-screen text:** ${sc.on_screen_text || '—'}\n- **Voiceover:** ${sc.voiceover || '—'}`,
    )
    .join('\n\n');
  return `# ${s.title} (v${version})\n\n**Format:** ${s.format} · **Duration:** ~${s.duration_sec}s\n\n**Hook:** ${s.hook}\n\n**Retention beats:**\n${s.retention_beats.map((b) => `- ${b}`).join('\n') || '- —'}\n\n${scenes}\n\n**CTA:** ${s.cta || '—'}\n`;
}

export function buildScriptPrompt(
  ch: Channel,
  v: Video,
  revision?: { previous: Script; version: number; review?: OriginalityReview; notes?: string },
): string {
  const brief = v.topic_brief;
  let p = `Write the script for this video.

## Channel
- Name: ${ch.name}
- Niche: ${ch.niche}
- Language: ${ch.language} (write all on-screen text and voiceover in this language)
- Platforms: ${ch.platforms.join(', ')}

## Brand voice
${ch.brand_voice || '(not set)'}

## Visual style
${ch.visual_style || '(not set)'}

## Video
- Topic: ${v.topic || v.title}
- Working title: ${v.title}
- Hook idea: ${brief.hook ?? '—'}
- Angle: ${brief.angle ?? '—'}
- Evidence / why it works: ${brief.evidence ?? '—'}
- Format: ${FORMAT_GUIDE[v.format]}
- Video type "${v.video_type}": ${TYPE_GUIDE[v.video_type]}
`;
  if (revision) {
    p += `
## This is a revision of v${revision.version}
Previous script:
\`\`\`json
${JSON.stringify(revision.previous, null, 2)}
\`\`\`
`;
    if (revision.review) {
      p += `
Originality review of v${revision.version} (${revision.review.verdict}, score ${revision.review.score}): ${revision.review.summary}
${revision.review.issues.map((i) => `- [${i.type}] "${i.quote}" → suggested: ${i.rewrite}`).join('\n')}
`;
    }
    if (revision.notes) p += `\nCreator's notes (highest priority):\n${revision.notes}\n`;
    p += `\nKeep what works, fix every point above, and don't just swap synonyms.\n`;
  }
  p += `
## Output contract
Reply with ONLY one JSON object in a \`\`\`json fenced block, nothing after it:
{"title":"…","hook":"exact words/visual of the first 2 seconds","format":"${v.format}","duration_sec":45,
 "retention_beats":["what re-hooks the viewer and when, e.g. '0:12 pattern interrupt: …'"],
 "scenes":[{"n":1,"duration_sec":3,"visual":"…","on_screen_text":"…","voiceover":"…"}],
 "cta":"…"}
Scene durations must add up to duration_sec (±10%).`;
  return p;
}

interface Deps extends PhaseDeps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  videoDir: (slug: string, videoId: string) => string;
}

export const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8'));

export function scriptHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'script',
    agent: 'script-writer',
    async execute(ctx) {
      const { job, emit } = ctx;
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const input = (job.input ?? {}) as { notes?: string };
      const dir = path.join(deps.videoDir(ch.slug, video.id), 'script');
      fs.mkdirSync(dir, { recursive: true });

      const prev = deps.artifacts.latest(video.id, 'script');
      const prevReview = prev && deps.artifacts.list(video.id, 'review').find((r) => r.meta.scriptArtifactId === prev.id);
      const revision = prev
        ? {
            previous: readJson<Script>(prev.path),
            version: prev.version,
            review: prevReview ? readJson<OriginalityReview>(prevReview.path) : undefined,
            notes: [prev.notes, input.notes].filter(Boolean).join('\n') || undefined,
          }
        : undefined;

      const version = deps.artifacts.nextVersion(video.id, 'script');
      const prompt = buildScriptPrompt(ch, video, revision);
      fs.writeFileSync(path.join(dir, `prompt.v${version}.md`), prompt);

      const res = await runJobAgent(ctx, deps, prompt, dir);
      const script = extractJson(res.text, scriptSchema, 'script') as Script;
      const total = script.scenes.reduce((s, x) => s + x.duration_sec, 0);
      if (Math.abs(total - script.duration_sec) > script.duration_sec * 0.15) {
        emit({ type: 'log', level: 'warn', message: `Scene durations add up to ${total}s but duration_sec is ${script.duration_sec}s` });
      }

      const jsonPath = path.join(dir, `script.v${version}.json`);
      fs.writeFileSync(jsonPath, JSON.stringify(script, null, 2));
      fs.writeFileSync(path.join(dir, `script.v${version}.md`), renderScriptMarkdown(script, version));
      const artifact = deps.artifacts.add({
        videoId: video.id,
        kind: 'script',
        path: jsonPath,
        version,
        meta: { title: script.title, duration_sec: script.duration_sec, scenes: script.scenes.length, jobId: job.id },
      });

      // New version → needs fresh approval; re-runs rewind the pipeline to SCRIPTED.
      deps.artifacts.clearApproval(video.id, 'script');
      deps.videos.update(video.id, { status: statusAfterPhase('script'), title: video.title || script.title });
      emit({ type: 'log', level: 'info', message: `Saved script v${version}; queued originality review` });

      ctx.enqueue({ phase: 'review', videoId: video.id, channelId: ch.id, input: { scriptArtifactId: artifact.id } });
      return { result: { artifactId: artifact.id, version }, costUsd: res.costUsd };
    },
  };
}

/** Deterministic fake output for the mock runner. */
export function mockScript(prompt: string): string {
  const topic = prompt.match(/- Topic: (.*)/)?.[1] ?? 'Mock topic';
  const revision = /This is a revision of v(\d+)/.exec(prompt);
  const scenes = Array.from({ length: 5 }, (_, i) => ({
    n: i + 1,
    duration_sec: 9,
    visual: `Mock visual ${i + 1} for ${topic}`,
    on_screen_text: i === 0 ? 'Wait for it…' : `Point ${i}`,
    voiceover: `Mock voiceover line ${i + 1}${revision ? ` (revised from v${revision[1]})` : ''}.`,
  }));
  const script = {
    title: topic,
    hook: `You've been told the wrong story about ${topic}.`,
    format: prompt.includes('Long-form YouTube') ? 'long' : 'short',
    duration_sec: 45,
    retention_beats: ['0:08 open loop', '0:25 twist'],
    scenes,
    cta: 'Follow for part 2.',
  };
  return '```json\n' + JSON.stringify(script, null, 2) + '\n```';
}
