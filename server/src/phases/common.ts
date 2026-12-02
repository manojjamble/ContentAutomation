import type { z } from 'zod';
import type { Settings } from '../../../shared/types.ts';
import type { JobContext } from '../jobs/queue.ts';
import { loadAgentDef } from '../runner/agentDefs.ts';

export interface PhaseDeps {
  agentsDir: string;
  settings: () => Settings;
}

/** Run the job's agent with current settings; throws on failure so the queue marks the job failed. */
export async function runJobAgent(ctx: JobContext, deps: PhaseDeps, prompt: string, cwd: string) {
  const agent = loadAgentDef(deps.agentsDir, ctx.job.agent);
  const s = deps.settings();
  const res = await ctx.runner.run({
    agent,
    prompt,
    cwd,
    signal: ctx.signal,
    model: s.model || undefined,
    maxTurns: s.maxTurns || undefined,
    onEvent: ctx.emit,
    onRaw: ctx.logRaw,
  });
  if (!res.ok) throw new Error(res.error ?? 'Agent failed');
  return res;
}

/** Parse the agent's final message: last ```json fence that matches the schema (or the outermost {...}). */
export function extractJson<S extends z.ZodTypeAny>(text: string, schema: S, what: string): z.infer<S> {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = fences.length ? fences.reverse() : [text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  let lastErr: unknown;
  for (const c of candidates) {
    try {
      return schema.parse(JSON.parse(c));
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Could not parse ${what} JSON from agent output: ${(lastErr as Error)?.message ?? 'no JSON found'}`);
}
