import fs from 'node:fs';
import path from 'node:path';
import type { AgentDef } from './types.ts';

/**
 * Minimal frontmatter parser for subagent files (only flat `key: value` and `- item` lists —
 * the subset our agent files use). Avoids a YAML dependency.
 */
export function parseAgentMarkdown(src: string, fallbackName = ''): AgentDef {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error('Agent file is missing YAML frontmatter');
  const fm: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      (fm[listKey] as string[]).push(item[1].trim());
      continue;
    }
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const [, k, v] = kv;
    if (v === '') {
      fm[k] = [];
      listKey = k;
    } else {
      fm[k] = v.replace(/^["']|["']$/g, '').trim();
      listKey = null;
    }
  }
  const list = (raw: string | string[] | undefined) =>
    Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',').map((t) => t.trim()).filter(Boolean) : [];
  const tools = list(fm.tools);
  const disallowedTools = list(fm.disallowedTools);
  const name = (fm.name as string) || fallbackName;
  if (!name) throw new Error('Agent file has no name');
  if (!fm.description) throw new Error(`Agent "${name}" has no description`);
  return {
    name,
    description: fm.description as string,
    prompt: m[2].trim(),
    tools,
    disallowedTools,
    model: typeof fm.model === 'string' && fm.model ? fm.model : undefined,
  };
}

export function loadAgentDef(agentsDir: string, name: string): AgentDef {
  const file = path.join(agentsDir, `${name}.md`);
  if (!fs.existsSync(file)) throw new Error(`Agent definition not found: ${file}`);
  return parseAgentMarkdown(fs.readFileSync(file, 'utf8'), name);
}

export function listAgentDefs(agentsDir: string): AgentDef[] {
  if (!fs.existsSync(agentsDir)) return [];
  return fs
    .readdirSync(agentsDir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => parseAgentMarkdown(fs.readFileSync(path.join(agentsDir, f), 'utf8'), f.replace(/\.md$/, '')));
}
