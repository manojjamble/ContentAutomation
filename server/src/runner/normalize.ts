import type { AgentRunResult, RunnerEvent } from './types.ts';

const PREVIEW = 600;
const preview = (s: string) => (s.length > PREVIEW ? s.slice(0, PREVIEW) + '…' : s);

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((c: any) => (c?.type === 'text' ? c.text : c?.type ? `[${c.type}]` : '')).join('\n');
  }
  return JSON.stringify(content ?? '');
}

/**
 * Map one message from `claude -p --output-format stream-json --verbose` (or an SDKMessage —
 * same shape) to zero or more RunnerEvents. Unknown messages are ignored (kept in the raw log).
 */
export function normalizeMessage(msg: any): RunnerEvent[] {
  if (!msg || typeof msg !== 'object') return [];
  switch (msg.type) {
    case 'system':
      if (msg.subtype === 'init') {
        return [{ type: 'init', model: msg.model, tools: msg.tools, cwd: msg.cwd, sessionId: msg.session_id }];
      }
      return [];
    case 'assistant': {
      // Skip messages from nested subagents' internals only if needed later; keep everything for now.
      const blocks: any[] = msg.message?.content ?? [];
      const out: RunnerEvent[] = [];
      for (const b of blocks) {
        if (b.type === 'text' && b.text?.trim()) out.push({ type: 'text', text: b.text });
        else if (b.type === 'tool_use') out.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input });
      }
      return out;
    }
    case 'user': {
      const blocks = msg.message?.content;
      if (!Array.isArray(blocks)) return [];
      return blocks
        .filter((b: any) => b.type === 'tool_result')
        .map((b: any) => ({
          type: 'tool_result' as const,
          toolUseId: b.tool_use_id,
          isError: !!b.is_error,
          preview: preview(contentToText(b.content)),
        }));
    }
    case 'result':
      return [
        {
          type: 'result',
          subtype: msg.subtype,
          isError: !!msg.is_error || msg.subtype !== 'success',
          result: typeof msg.result === 'string' ? msg.result : undefined,
          errors: Array.isArray(msg.errors) ? msg.errors : undefined,
          costUsd: typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : undefined,
          durationMs: msg.duration_ms,
          numTurns: msg.num_turns,
        },
      ];
    default:
      return [];
  }
}

/** Turn the final `result` event (if any) into an AgentRunResult. */
export function toRunResult(result: Extract<RunnerEvent, { type: 'result' }> | undefined, fallbackError?: string): AgentRunResult {
  if (!result) return { ok: false, text: '', error: fallbackError ?? 'Agent exited without a result message' };
  if (result.isError) {
    return {
      ok: false,
      text: result.result ?? '',
      costUsd: result.costUsd,
      numTurns: result.numTurns,
      error: result.errors?.join('; ') || result.result || `Agent finished with ${result.subtype}`,
    };
  }
  return { ok: true, text: result.result ?? '', costUsd: result.costUsd, numTurns: result.numTurns };
}
