import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { OriginalityReview, Script } from '../../../shared/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { extractJson, runJobAgent, type PhaseDeps } from './common.ts';
import { readJson } from './script.ts';

export const reviewSchema = z.object({
  verdict: z.enum(['pass', 'fail']),
  score: z.coerce.number().min(0).max(100),
  summary: z.string().default(''),
  issues: z
    .array(
      z.object({
        type: z.string().default('other'),
        quote: z.string().default(''),
        similar_to: z.string().optional(),
        rewrite: z.string().default(''),
      }),
    )
    .default([]),
});

const MAX_PER_SCRIPT = 2500;

/** Compact text form of a past script: hook, beats, VO and on-screen text — what templating shows up in. */
export function compactScript(s: Script): string {
  const lines = [
    `TITLE: ${s.title}`,
    `HOOK: ${s.hook}`,
    `BEATS: ${s.retention_beats.join(' | ')}`,
    ...s.scenes.map((sc) => `S${sc.n}: [${sc.on_screen_text}] ${sc.voiceover}`),
    `CTA: ${s.cta}`,
  ].join('\n');
  return lines.length > MAX_PER_SCRIPT ? lines.slice(0, MAX_PER_SCRIPT) + '…' : lines;
}

export function buildReviewPrompt(channelName: string, script: Script, past: Script[]): string {
  return `Review this new script for channel "${channelName}" for originality against the channel's recent scripts.

## New script
\`\`\`json
${JSON.stringify(script, null, 2)}
\`\`\`

## Last ${past.length} scripts on this channel (newest first)
${past.length ? past.map((s, i) => `--- #${i + 1}\n${compactScript(s)}`).join('\n\n') : '(none yet — judge the script on its own: generic AI phrasing, stock hooks, filler)'}

## Output contract
Reply with ONLY one JSON object in a \`\`\`json fenced block, nothing after it:
{"verdict":"pass|fail","score":0-100,"summary":"one paragraph",
 "issues":[{"type":"structure|hook|phrase|cta|voice|other","quote":"exact text from the new script","similar_to":"which past script / pattern it echoes","rewrite":"a concrete replacement line"}]}
verdict = "fail" if score < 70 or any issue would make the video look mass-produced.`;
}

interface Deps extends PhaseDeps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
}

export function reviewHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'review',
    agent: 'originality-reviewer',
    async execute(ctx) {
      const { job, emit } = ctx;
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const { scriptArtifactId } = (job.input ?? {}) as { scriptArtifactId?: number };
      const scriptArt = scriptArtifactId ? deps.artifacts.get(scriptArtifactId) : deps.artifacts.latest(video.id, 'script');
      if (!scriptArt || scriptArt.video_id !== video.id) throw new Error('Script artifact not found for this video');

      const script = readJson<Script>(scriptArt.path);
      const past = deps.artifacts
        .recentChannelScripts(ch.id, video.id, 20)
        .flatMap((a) => (fs.existsSync(a.path) ? [readJson<Script>(a.path)] : []));
      const dir = path.dirname(scriptArt.path);
      const prompt = buildReviewPrompt(ch.name, script, past);

      const res = await runJobAgent(ctx, deps, prompt, dir);
      const review = extractJson(res.text, reviewSchema, 'review') as OriginalityReview;
      const version = deps.artifacts.nextVersion(video.id, 'review');
      const file = path.join(dir, `review.v${version}.json`);
      fs.writeFileSync(file, JSON.stringify(review, null, 2));
      const artifact = deps.artifacts.add({
        videoId: video.id,
        kind: 'review',
        path: file,
        version,
        meta: { scriptArtifactId: scriptArt.id, scriptVersion: scriptArt.version, verdict: review.verdict, score: review.score, compared: past.length },
      });
      emit({
        type: 'log',
        level: review.verdict === 'pass' ? 'info' : 'warn',
        message: `Originality ${review.verdict.toUpperCase()} (score ${review.score}, compared with ${past.length} scripts)`,
      });
      return { result: { artifactId: artifact.id, verdict: review.verdict, score: review.score }, costUsd: res.costUsd };
    },
  };
}

export function mockReview(prompt: string): string {
  const revised = prompt.includes('revised from v');
  const review: OriginalityReview = revised
    ? { verdict: 'pass', score: 84, summary: 'Mock: distinct hook and structure.', issues: [] }
    : {
        verdict: 'fail',
        score: 58,
        summary: 'Mock: the hook uses a stock "wrong story" template.',
        issues: [{ type: 'hook', quote: "You've been told the wrong story", similar_to: 'generic template', rewrite: 'Open on the concrete object instead.' }],
      };
  return '```json\n' + JSON.stringify(review) + '\n```';
}
