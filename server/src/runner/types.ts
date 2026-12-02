// AgentRunner abstraction: the queue and phases only talk to this interface,
// so the CLI (`claude -p`), the Agent SDK, or a mock can be swapped via Settings.

/** A subagent definition parsed from `.claude/agents/<name>.md`. */
export interface AgentDef {
  name: string;
  description: string;
  prompt: string; // markdown body = system prompt
  /**
   * Exact built-in tool allowlist ChannelOps grants (`--tools` + `--allowedTools`). [] = no tools.
   * NOTE: interactive Claude Code treats a missing/empty `tools:` as *all* tools, so tool-less agent
   * files also list `disallowedTools` for safety outside ChannelOps.
   */
  tools: string[];
  disallowedTools: string[];
  model?: string;
}

/** Normalized, UI-friendly event. Both runners map stream-json / SDKMessage into these. */
export type RunnerEvent =
  | { type: 'init'; model?: string; tools?: string[]; cwd?: string; sessionId?: string }
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id?: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId?: string; isError: boolean; preview: string }
  | {
      type: 'result';
      subtype: string;
      isError: boolean;
      result?: string;
      errors?: string[];
      costUsd?: number;
      durationMs?: number;
      numTurns?: number;
    }
  | { type: 'stderr'; text: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };

export interface AgentRunRequest {
  agent: AgentDef;
  prompt: string;
  cwd: string;
  signal: AbortSignal;
  model?: string; // overrides agent.model
  maxTurns?: number;
  onEvent: (e: RunnerEvent) => void;
  onRaw?: (line: string) => void; // raw transcript line for the job log file
}

export interface AgentRunResult {
  ok: boolean;
  text: string; // final result text (empty on failure)
  costUsd?: number;
  numTurns?: number;
  error?: string;
}

export interface AgentRunner {
  readonly kind: RunnerKind;
  run(req: AgentRunRequest): Promise<AgentRunResult>;
}

export { RUNNER_KINDS, type RunnerKind } from '../../../shared/types.ts';
import type { RunnerKind } from '../../../shared/types.ts';
