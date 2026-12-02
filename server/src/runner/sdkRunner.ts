import { normalizeMessage, toRunResult } from './normalize.ts';
import type { AgentRunner, AgentRunRequest, AgentRunResult, RunnerEvent } from './types.ts';

/**
 * Runs an agent via @anthropic-ai/claude-agent-sdk `query()`.
 * Per the SDK docs this authenticates with ANTHROPIC_API_KEY (or Bedrock/Vertex env vars),
 * so it bills API usage, not your Claude plan. Prefer the CLI runner for plan usage.
 */
export class SdkRunner implements AgentRunner {
  readonly kind = 'sdk' as const;

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    req.signal.addEventListener('abort', onAbort, { once: true });
    const { agent } = req;
    let finalResult: Extract<RunnerEvent, { type: 'result' }> | undefined;
    try {
      const q = query({
        prompt: req.prompt,
        options: {
          cwd: req.cwd,
          abortController,
          agent: agent.name,
          agents: {
            [agent.name]: {
              description: agent.description,
              prompt: agent.prompt,
              ...(agent.tools.length ? { tools: agent.tools } : {}),
              ...(agent.disallowedTools.length ? { disallowedTools: agent.disallowedTools } : {}),
              model: agent.model,
            },
          },
          tools: agent.tools, // [] = no built-in tools for the session
          allowedTools: agent.tools,
          permissionMode: 'dontAsk',
          persistSession: false,
          model: req.model || agent.model,
          maxTurns: req.maxTurns,
          stderr: (text: string) => req.onEvent({ type: 'stderr', text }),
        },
      });
      for await (const msg of q) {
        req.onRaw?.(JSON.stringify(msg));
        for (const e of normalizeMessage(msg)) {
          if (e.type === 'result') finalResult = e;
          req.onEvent(e);
        }
      }
      return toRunResult(finalResult);
    } catch (err) {
      if (req.signal.aborted) return { ok: false, text: '', error: 'Cancelled' };
      return { ok: false, text: '', error: (err as Error).message };
    } finally {
      req.signal.removeEventListener('abort', onAbort);
    }
  }
}
