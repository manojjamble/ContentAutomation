#!/usr/bin/env node
// Stands in for `claude -p ... --output-format stream-json --verbose` in tests.
const args = process.argv.slice(2);
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
if (process.env.FAKE_CLAUDE_MODE === 'crash') {
  process.stderr.write('Not logged in\n');
  process.exit(1);
}
out({ type: 'system', subtype: 'init', model: 'fake-model', tools: ['WebSearch'], cwd: process.cwd(), session_id: 's1' });
out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Searching' }, { type: 'tool_use', id: 't1', name: 'WebSearch', input: { query: 'x' } }] } });
out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'results' }] }] } });
if (process.env.FAKE_CLAUDE_MODE === 'hang') setInterval(() => {}, 1000);
else out({ type: 'result', subtype: 'success', is_error: false, result: 'ARGS:' + JSON.stringify(args), total_cost_usd: 0.02, duration_ms: 10, num_turns: 2 });
