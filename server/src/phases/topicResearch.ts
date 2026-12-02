import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Channel, TopicResearchResult } from '../../../shared/types.ts';
import type { DB } from '../db/index.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { ChannelRepo } from '../repos/channels.ts';
import { loadAgentDef } from '../runner/agentDefs.ts';
import type { Settings } from '../../../shared/types.ts';

export const AGENT = 'topic-researcher';

const topicSchema = z.object({
  rank: z.coerce.number().int(),
  title: z.string().min(1),
  hook: z.string().default(''),
  angle: z.string().default(''),
  evidence: z.string().default(''),
});
const outputSchema = z.object({ topics: z.array(topicSchema).min(1) });

export function usedTopics(db: DB, channelId: number): string[] {
  const rows = db
    .prepare(`SELECT topic, title FROM videos WHERE channel_id = ? ORDER BY created_at DESC LIMIT 200`)
    .all(channelId) as { topic: string; title: string }[];
  return [...new Set(rows.flatMap((r) => [r.topic, r.title]).filter(Boolean))];
}

export function buildPrompt(ch: Channel, used: string[]): string {
  return `Propose 10 ranked video topics for this channel.

## Channel
- Name: ${ch.name}
- Niche: ${ch.niche}
- Language: ${ch.language}
- Platforms: ${ch.platforms.join(', ') || 'youtube'}
- Default video type: ${ch.default_video_type}

## Brand voice
${ch.brand_voice || '(not set)'}

## Topics already used — do NOT propose these or close variants
${used.length ? used.map((t) => `- ${t}`).join('\n') : '(none yet)'}

## Output contract
Reply with ONLY one JSON object in a \`\`\`json fenced block, no other prose after it:
{"topics":[{"rank":1,"title":"…","hook":"first 2 seconds, spoken","angle":"what makes our take different","evidence":"why it can work: search interest, comparable videos, seasonality — cite sources if you found any"}]}
Exactly 10 topics, rank 1 = strongest. Write titles and hooks in the channel language (${ch.language}).`;
}

/** Extract the JSON payload from the agent's final message. Prefers the last ```json block. */
export function parseTopics(text: string) {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = fences.length ? fences.reverse() : [text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  let lastErr: unknown;
  for (const c of candidates) {
    try {
      const parsed = outputSchema.parse(JSON.parse(c));
      return parsed.topics.sort((a, b) => a.rank - b.rank);
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Could not parse topics JSON from agent output: ${(lastErr as Error)?.message ?? 'no JSON found'}`);
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function topicResearchHandler(deps: {
  db: DB;
  agentsDir: string;
  researchDir: (slug: string, jobId: string) => string;
  settings: () => Settings;
}): PhaseHandler {
  const channels = new ChannelRepo(deps.db);
  return {
    phase: 'research',
    agent: AGENT,
    async execute({ job, runner, signal, emit, logRaw }) {
      const ch = channels.get(job.channel_id ?? -1);
      if (!ch) throw new Error(`Channel ${job.channel_id} not found`);
      const agent = loadAgentDef(deps.agentsDir, job.agent);
      const used = usedTopics(deps.db, ch.id);
      const dir = deps.researchDir(ch.slug, job.id);
      fs.mkdirSync(dir, { recursive: true });
      const prompt = buildPrompt(ch, used);
      fs.writeFileSync(path.join(dir, 'prompt.md'), prompt);

      const s = deps.settings();
      const res = await runner.run({
        agent,
        prompt,
        cwd: dir,
        signal,
        model: s.model || undefined,
        maxTurns: s.maxTurns || undefined,
        onEvent: emit,
        onRaw: logRaw,
      });
      if (!res.ok) throw new Error(res.error ?? 'Agent failed');

      const parsed = parseTopics(res.text);
      const usedSet = new Set(used.map(norm));
      const topics = parsed.filter((t) => !usedSet.has(norm(t.title)));
      const droppedDuplicates = parsed.filter((t) => usedSet.has(norm(t.title))).map((t) => t.title);
      if (droppedDuplicates.length) {
        emit({ type: 'log', level: 'warn', message: `Dropped already-used topics: ${droppedDuplicates.join(', ')}` });
      }
      const topicsPath = path.join(dir, 'topics.json');
      fs.writeFileSync(topicsPath, JSON.stringify({ topics }, null, 2));
      const result: TopicResearchResult = { topics, topicsPath, droppedDuplicates };
      return { result, costUsd: res.costUsd };
    },
  };
}

/** Deterministic fake output for the mock runner. */
export function mockTopics(prompt: string): string {
  const niche = prompt.match(/- Niche: (.*)/)?.[1] ?? 'the niche';
  const topics = Array.from({ length: 10 }, (_, i) => ({
    rank: i + 1,
    title: `Mock topic ${i + 1}: ${niche.split(' ').slice(0, 4).join(' ')}`,
    hook: `What nobody tells you about #${i + 1}…`,
    angle: 'Mock angle — replace by switching Settings → runner to "cli".',
    evidence: 'Mock evidence.',
  }));
  return 'Here are the topics.\n```json\n' + JSON.stringify({ topics }, null, 2) + '\n```';
}
