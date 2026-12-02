import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAgentDef, parseAgentMarkdown } from '../src/runner/agentDefs.ts';
import { CliRunner } from '../src/runner/cliRunner.ts';
import { normalizeMessage, toRunResult } from '../src/runner/normalize.ts';
import type { AgentDef, RunnerEvent } from '../src/runner/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fake = path.join(here, 'fixtures/fake-claude.mjs');
const agent: AgentDef = { name: 'demo', description: 'Demo', prompt: 'Be brief.', tools: ['WebSearch', 'WebFetch'], disallowedTools: [], model: 'sonnet' };

describe('agent definitions', () => {
  it('parses comma and list tool syntax', () => {
    const a = parseAgentMarkdown('---\nname: a\ndescription: "Does A"\ntools: Read, Grep\n---\nBody\n');
    expect(a).toEqual({ name: 'a', description: 'Does A', prompt: 'Body', tools: ['Read', 'Grep'], disallowedTools: [], model: undefined });
    const b = parseAgentMarkdown('---\nname: b\ndescription: B\ntools:\n  - Read\n  - Write\nmodel: haiku\n---\nX');
    expect(b.tools).toEqual(['Read', 'Write']);
    expect(b.model).toBe('haiku');
  });

  it('tool-less agents grant nothing and deny dangerous tools for interactive use', () => {
    for (const n of ['script-writer', 'originality-reviewer', 'asset-prompt-writer']) {
      const a = loadAgentDef(path.join(here, '../../.claude/agents'), n);
      expect(a.tools).toEqual([]);
      expect(a.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Write', 'Edit']));
    }
  });

  it('loads the shipped topic-researcher with web tools only', () => {
    const a = loadAgentDef(path.join(here, '../../.claude/agents'), 'topic-researcher');
    expect(a.tools).toEqual(['WebSearch', 'WebFetch']);
    expect(a.prompt).toMatch(/output contract/i);
  });
});

describe('normalizeMessage', () => {
  it('maps init, assistant blocks, tool results and result', () => {
    expect(normalizeMessage({ type: 'system', subtype: 'init', model: 'm', tools: [], session_id: 's' })[0]).toMatchObject({ type: 'init', model: 'm' });
    const a = normalizeMessage({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', name: 'WebSearch', input: { q: 1 } }] } });
    expect(a.map((e) => e.type)).toEqual(['text', 'tool_use']);
    const r = normalizeMessage({ type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['too many'] })[0];
    expect(toRunResult(r as Extract<RunnerEvent, { type: 'result' }>)).toMatchObject({ ok: false, error: 'too many' });
    expect(normalizeMessage({ type: 'stream_event' })).toEqual([]);
  });
});

describe('CliRunner', () => {
  afterEach(() => delete process.env.FAKE_CLAUDE_MODE);

  it('builds headless args with the prompt before variadic tool flags', () => {
    const args = CliRunner.buildArgs({ agent, prompt: 'Go', maxTurns: 5 });
    expect(args.slice(0, 2)).toEqual(['-p', 'Go']);
    expect(args).toEqual(expect.arrayContaining(['--output-format', 'stream-json', '--verbose', '--agent', 'demo', '--permission-mode', 'dontAsk', '--max-turns', '5']));
    expect(args.slice(-4)).toEqual(['WebSearch,WebFetch', '--allowedTools', 'WebSearch', 'WebFetch']);
    expect(JSON.parse(args[args.indexOf('--agents') + 1]).demo).toMatchObject({ prompt: 'Be brief.', tools: ['WebSearch', 'WebFetch'] });
    const noTools = CliRunner.buildArgs({ agent: { ...agent, tools: [], disallowedTools: ['Bash'] }, prompt: 'Go' });
    expect(noTools.slice(-2)).toEqual(['--tools', '']);
    const def = JSON.parse(noTools[noTools.indexOf('--agents') + 1]).demo;
    expect(def.tools).toBeUndefined(); // empty list would mean "all tools" to Claude Code
    expect(def.disallowedTools).toEqual(['Bash']);
  });

  it('streams normalized events from a stream-json process', async () => {
    const events: RunnerEvent[] = [];
    const raw: string[] = [];
    const res = await new CliRunner(fake).run({
      agent, prompt: 'Go', cwd: here, signal: new AbortController().signal,
      onEvent: (e) => events.push(e), onRaw: (l) => raw.push(l),
    });
    expect(res.ok).toBe(true);
    expect(res.costUsd).toBe(0.02);
    expect(JSON.parse(res.text.replace('ARGS:', ''))).toContain('--agent');
    expect(events.map((e) => e.type)).toEqual(['init', 'text', 'tool_use', 'tool_result', 'result']);
    expect(raw).toHaveLength(4);
  });

  it('reports a crash with stderr', async () => {
    process.env.FAKE_CLAUDE_MODE = 'crash';
    const res = await new CliRunner(fake).run({ agent, prompt: 'Go', cwd: here, signal: new AbortController().signal, onEvent: () => {} });
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/code 1: Not logged in/) });
  });

  it('kills the process on abort', async () => {
    process.env.FAKE_CLAUDE_MODE = 'hang';
    const ac = new AbortController();
    const p = new CliRunner(fake).run({
      agent, prompt: 'Go', cwd: here, signal: ac.signal,
      onEvent: (e) => e.type === 'tool_result' && ac.abort(),
    });
    expect(await p).toMatchObject({ ok: false, error: 'Cancelled' });
  });

  it('explains a missing binary', async () => {
    const res = await new CliRunner('/nonexistent/claude').run({ agent, prompt: 'Go', cwd: here, signal: new AbortController().signal, onEvent: () => {} });
    expect(res.error).toMatch(/is Claude Code installed/);
  });
});

it('fixture is executable', () => expect(fs.statSync(fake).mode & 0o111).toBeTruthy());
