import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { normalizeMessage, toRunResult } from './normalize.ts';
import type { AgentRunner, AgentRunRequest, AgentRunResult, RunnerEvent } from './types.ts';

/**
 * Runs an agent headless via the Claude Code CLI, using the user's own Claude Code login.
 * Flags verified against code.claude.com/docs/en/cli-reference (see docs/DECISIONS.md, M2).
 */
export class CliRunner implements AgentRunner {
  readonly kind = 'cli' as const;
  constructor(private bin = process.env.CLAUDE_BIN || 'claude') {}

  static buildArgs(req: Pick<AgentRunRequest, 'agent' | 'prompt' | 'model' | 'maxTurns'>): string[] {
    const { agent } = req;
    const agentsJson = JSON.stringify({
      [agent.name]: {
        description: agent.description,
        prompt: agent.prompt,
        // An empty `tools` list would mean "all tools" to Claude Code; the session-level `--tools ""`
        // below is what removes every tool, so only send a non-empty list.
        ...(agent.tools.length ? { tools: agent.tools } : {}),
        ...(agent.disallowedTools.length ? { disallowedTools: agent.disallowedTools } : {}),
        ...(agent.model ? { model: agent.model } : {}),
      },
    });
    const model = req.model || agent.model;
    // The prompt goes right after -p: --tools/--allowedTools are variadic and must come last.
    return [
      '-p',
      req.prompt,
      '--output-format', 'stream-json',
      '--verbose',
      '--agents', agentsJson,
      '--agent', agent.name,
      '--permission-mode', 'dontAsk', // anything not pre-approved is denied, never prompts
      '--no-session-persistence',
      ...(model ? ['--model', model] : []),
      ...(req.maxTurns ? ['--max-turns', String(req.maxTurns)] : []),
      '--tools', agent.tools.join(','),
      ...(agent.tools.length ? ['--allowedTools', ...agent.tools] : []),
    ];
  }

  run(req: AgentRunRequest): Promise<AgentRunResult> {
    return new Promise((resolve) => {
      let finalResult: Extract<RunnerEvent, { type: 'result' }> | undefined;
      let stderrTail = '';
      const child = spawn(this.bin, CliRunner.buildArgs(req), {
        cwd: req.cwd,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const onAbort = () => {
        child.kill('SIGTERM');
        setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 5000).unref();
      };
      if (req.signal.aborted) onAbort();
      req.signal.addEventListener('abort', onAbort, { once: true });

      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        if (!line.trim()) return;
        req.onRaw?.(line);
        let msg: unknown;
        try {
          msg = JSON.parse(line);
        } catch {
          req.onEvent({ type: 'stderr', text: line });
          return;
        }
        for (const e of normalizeMessage(msg)) {
          if (e.type === 'result') finalResult = e;
          req.onEvent(e);
        }
      });
      child.stderr.on('data', (buf: Buffer) => {
        const text = buf.toString();
        stderrTail = (stderrTail + text).slice(-2000);
        req.onEvent({ type: 'stderr', text });
      });

      child.on('error', (err) => {
        req.signal.removeEventListener('abort', onAbort);
        const hint = (err as NodeJS.ErrnoException).code === 'ENOENT' ? ` — is Claude Code installed? (${this.bin})` : '';
        resolve({ ok: false, text: '', error: `Failed to start CLI: ${err.message}${hint}` });
      });
      child.on('close', (code, sig) => {
        req.signal.removeEventListener('abort', onAbort);
        if (req.signal.aborted) return resolve({ ok: false, text: '', error: 'Cancelled' });
        const fallback = `claude exited with ${sig ?? `code ${code}`}${stderrTail ? `: ${stderrTail.trim()}` : ''}`;
        resolve(toRunResult(finalResult, fallback));
      });
    });
  }
}
