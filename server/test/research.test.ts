import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { openDb, type DB } from '../src/db/index.ts';
import type { JobQueue } from '../src/jobs/queue.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import { mockTopics, parseTopics } from '../src/phases/topicResearch.ts';
import { MockRunner } from '../src/runner/mockRunner.ts';

let db: DB, app: FastifyInstance, queue: JobQueue, tmp: string;

beforeEach(async () => {
  db = openDb(':memory:');
  seedIfEmpty(db);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-'));
  ({ app, queue } = await buildApp({
    db,
    logDir: path.join(tmp, 'logs'),
    researchDir: (slug, id) => path.join(tmp, slug, id),
    runners: { mock: new MockRunner({ 'topic-researcher': mockTopics }, 0) },
  }));
  await app.inject({ method: 'PATCH', url: '/api/settings', payload: { runner: 'mock' } });
});
afterEach(async () => {
  await app.close();
  db.close();
});

describe('parseTopics', () => {
  it('reads the last fenced json block and sorts by rank', () => {
    const t = parseTopics('x ```json\n{"topics":[{"rank":2,"title":"B"},{"rank":1,"title":"A"}]}\n``` done');
    expect(t.map((x) => x.title)).toEqual(['A', 'B']);
  });
  it('throws a readable error for bad output', () => {
    expect(() => parseTopics('sorry, no idea')).toThrow(/Could not parse topics JSON/);
  });
});

describe('topic research flow', () => {
  it('runs topic-researcher via the queue and stores topics', async () => {
    db.prepare(`INSERT INTO videos (id, channel_id, title, topic, video_type) VALUES ('v1', (SELECT id FROM channels WHERE slug='byte-sized-ai'), 'Mock topic 3: Practical AI tools and', 'x', 'remotion-only')`).run();
    const res = await app.inject({ method: 'POST', url: '/api/channels/byte-sized-ai/research' });
    expect(res.statusCode).toBe(201);
    const job = res.json();
    expect(job).toMatchObject({ phase: 'research', agent: 'topic-researcher', status: 'queued' });

    const dup = await app.inject({ method: 'POST', url: '/api/channels/byte-sized-ai/research' });
    expect(dup.statusCode).toBe(409);

    await queue.idle();
    const latest = (await app.inject({ url: '/api/channels/byte-sized-ai/research' })).json();
    expect(latest.latestSuccess.id).toBe(job.id);
    const result = latest.latestSuccess.result;
    expect(result.topics).toHaveLength(9);
    expect(result.droppedDuplicates).toEqual(['Mock topic 3: Practical AI tools and']);
    expect(JSON.parse(fs.readFileSync(result.topicsPath, 'utf8')).topics).toHaveLength(9);
    expect(fs.readFileSync(path.join(path.dirname(result.topicsPath), 'prompt.md'), 'utf8')).toMatch(/Mock topic 3/);

    const events = (await app.inject({ url: `/api/jobs/${job.id}/events` })).json();
    expect(events.map((e: any) => e.type)).toEqual(expect.arrayContaining(['init', 'tool_use', 'result']));
  });

  it('validates settings', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { agentConcurrency: 0 } })).statusCode).toBe(400);
    const s = (await app.inject({ method: 'PATCH', url: '/api/settings', payload: { agentConcurrency: 3 } })).json();
    expect(s).toMatchObject({ agentConcurrency: 3, runner: 'mock' });
  });

  it('lists agent definitions', async () => {
    const agents = (await app.inject({ url: '/api/agents' })).json();
    expect(agents.map((a: any) => a.name)).toContain('topic-researcher');
  });
});
