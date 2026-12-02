import type { AgentRunner, AgentRunRequest, AgentRunResult } from './types.ts';

export type MockScript = (prompt: string) => string;

/**
 * Fake runner for tests and for clicking through the UI without spending plan usage.
 * Emits a realistic event sequence, then returns the output of the agent's mock script.
 */
export class MockRunner implements AgentRunner {
  readonly kind = 'mock' as const;
  constructor(
    private scripts: Record<string, MockScript> = {},
    private stepMs = Number(process.env.MOCK_STEP_MS ?? 400),
  ) {}

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const sleep = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (req.signal.aborted) return reject(new Error('Cancelled'));
        const t = setTimeout(resolve, ms);
        req.signal.addEventListener('abort', () => (clearTimeout(t), reject(new Error('Cancelled'))), { once: true });
      });
    try {
      req.onEvent({ type: 'init', model: 'mock', tools: req.agent.tools, cwd: req.cwd });
      await sleep(this.stepMs);
      req.onEvent({ type: 'text', text: `(mock) Working as ${req.agent.name}…` });
      if (req.agent.tools.includes('WebSearch')) {
        req.onEvent({ type: 'tool_use', id: 'mock-1', name: 'WebSearch', input: { query: 'trending topics' } });
        await sleep(this.stepMs);
        req.onEvent({ type: 'tool_result', toolUseId: 'mock-1', isError: false, preview: '(mock search results)' });
      }
      await sleep(this.stepMs);
      const script = this.scripts[req.agent.name];
      if (!script) throw new Error(`No mock script for agent "${req.agent.name}"`);
      const text = script(req.prompt);
      req.onEvent({ type: 'text', text });
      req.onEvent({ type: 'result', subtype: 'success', isError: false, result: text, costUsd: 0, numTurns: 2 });
      return { ok: true, text, costUsd: 0, numTurns: 2 };
    } catch (err) {
      return { ok: false, text: '', error: (err as Error).message };
    }
  }
}
