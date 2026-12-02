import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { openDb, type DB } from '../src/db/index.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import type { JobQueue } from '../src/jobs/queue.ts';
import { mockReview } from '../src/phases/review.ts';
import { mockScript } from '../src/phases/script.ts';
import { mockTopics } from '../src/phases/topicResearch.ts';
import { MockRunner } from '../src/runner/mockRunner.ts';
import type { VideoDetail } from '../../shared/types.ts';

let db: DB, app: FastifyInstance, queue: JobQueue, tmp: string;

beforeEach(async () => {
  db = openDb(':memory:');
  seedIfEmpty(db);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-pipe-'));
  ({ app, queue } = await buildApp({
    db,
    dataDir: tmp,
    logDir: path.join(tmp, 'logs'),
    researchDir: (slug, id) => path.join(tmp, slug, 'research', id),
    videoDir: (slug, id) => path.join(tmp, slug, 'videos', id),
    runners: {
      mock: new MockRunner({ 'topic-researcher': mockTopics, 'script-writer': mockScript, 'originality-reviewer': mockReview }, 0),
    },
  }));
  await app.inject({ method: 'PATCH', url: '/api/settings', payload: { runner: 'mock' } });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const get = async (url: string) => (await app.inject({ url })).json();
const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });
const detail = (id: string): Promise<VideoDetail> => get(`/api/videos/${id}`);

describe('M3 pipeline: topic → script → review → approval', () => {
  it('runs the full flow with versioning, revision and approval gate', async () => {
    // Research and pick topic #2
    const research = (await post('/api/channels/tiny-history/research')).json();
    await queue.idle();
    const created = await post('/api/channels/tiny-history/videos', { researchJobId: research.id, rank: 2 });
    expect(created.statusCode).toBe(201);
    const video = created.json();
    expect(video).toMatchObject({ status: 'RESEARCHED', video_type: 'image-voice', format: 'short' });
    expect(video.topic_brief).toMatchObject({ rank: 2, researchJobId: research.id });
    const vdir = path.join(tmp, 'tiny-history', 'videos', video.id);
    for (const sub of ['script', 'assets/inbox', 'assets/ready', 'publish']) expect(fs.existsSync(path.join(vdir, sub))).toBe(true);

    // Gate: can't approve before a script exists; unimplemented phases → 501
    expect((await post(`/api/videos/${video.id}/phases/qa/run`)).statusCode).toBe(409); // every phase exists now; QA needs a render
    expect((await post(`/api/videos/${video.id}/phases/asset_prompts/run`)).statusCode).toBe(409); // needs approved script

    // Script v1 → auto originality review (mock fails v1)
    expect((await post(`/api/videos/${video.id}/phases/script/run`)).statusCode).toBe(201);
    expect((await post(`/api/videos/${video.id}/phases/script/run`)).statusCode).toBe(409); // one job per video
    await queue.idle();
    let d = await detail(video.id);
    expect(d.status).toBe('SCRIPTED');
    expect(d.current_phase).toBeNull();
    expect(d.gate?.title).toMatch(/Approve/);
    const s1 = d.artifacts.find((a) => a.kind === 'script' && a.version === 1)!;
    const r1 = d.artifacts.find((a) => a.kind === 'review')!;
    expect(r1.meta).toMatchObject({ scriptArtifactId: s1.id, verdict: 'fail' });
    expect(fs.existsSync(path.join(vdir, 'script', 'script.v1.md'))).toBe(true);
    expect((await get('/api/needs-action')).map((n: any) => n.video_id)).toContain(video.id);

    // Reject v1 with notes → re-run → v2 includes review + notes in prompt; review passes
    expect((await post(`/api/videos/${video.id}/artifacts/${s1.id}/reject`, {})).statusCode).toBe(400);
    expect((await post(`/api/videos/${video.id}/artifacts/${s1.id}/reject`, { notes: 'Less clickbait' })).json()).toMatchObject({ rejected: true });
    await post(`/api/videos/${video.id}/phases/script/run`, { notes: 'Mention the year' });
    await queue.idle();
    d = await detail(video.id);
    const s2 = d.artifacts.find((a) => a.kind === 'script' && a.version === 2)!;
    const prompt2 = fs.readFileSync(path.join(vdir, 'script', 'prompt.v2.md'), 'utf8');
    expect(prompt2).toMatch(/revision of v1/);
    expect(prompt2).toMatch(/Less clickbait/);
    expect(prompt2).toMatch(/Mention the year/);
    expect(prompt2).toMatch(/\[hook\]/);
    expect(d.artifacts.find((a) => a.kind === 'review' && a.meta.scriptArtifactId === s2.id)?.meta.verdict).toBe('pass');

    // Approve v2 → SCRIPT_APPROVED; asset prompts is the next phase
    const approved = (await post(`/api/videos/${video.id}/artifacts/${s2.id}/approve`)).json();
    expect(approved.approved).toBe(true);
    d = await detail(video.id);
    expect(d.status).toBe('SCRIPT_APPROVED');
    expect(d.gate).toBeNull();
    expect(d.actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ phase: 'script', kind: 'rerun', available: true }),
        expect.objectContaining({ phase: 'asset_prompts', kind: 'next', available: true }),
      ]),
    );
    expect((await get('/api/needs-action')).map((n: any) => n.video_id)).not.toContain(video.id);

    // Re-run script from SCRIPT_APPROVED → v3, rewinds to SCRIPTED and clears approval
    await post(`/api/videos/${video.id}/phases/script/run`);
    await queue.idle();
    d = await detail(video.id);
    expect(d.status).toBe('SCRIPTED');
    expect(d.artifacts.filter((a) => a.kind === 'script').map((a) => a.version)).toEqual([3, 2, 1]);
    expect(d.artifacts.some((a) => a.approved)).toBe(false);

    // Artifact content endpoint
    const content = await get(`/api/artifacts/${s2.id}/content`);
    expect(content.scenes).toHaveLength(5);
  });

  it('reviewer compares against other videos of the channel', async () => {
    const a = (await post('/api/channels/tiny-history/videos', { topic: 'The Great Emu War' })).json();
    const b = (await post('/api/channels/tiny-history/videos', { topic: 'Dancing plague of 1518' })).json();
    await post(`/api/videos/${a.id}/phases/script/run`);
    await queue.idle();
    await post(`/api/videos/${b.id}/phases/script/run`);
    await queue.idle();
    const rb = (await detail(b.id)).artifacts.find((x) => x.kind === 'review')!;
    expect(rb.meta.compared).toBe(1);
  });

  it('validates video creation and status guards', async () => {
    expect((await post('/api/channels/tiny-history/videos', {})).statusCode).toBe(400);
    const idea = (await post('/api/channels/tiny-history/videos', { title: 'Just an idea' })).json();
    expect(idea.status).toBe('IDEA');
    expect((await post(`/api/videos/${idea.id}/phases/nope/run`)).statusCode).toBe(404);
    const other = (await post('/api/channels/byte-sized-ai/videos', { topic: 'x' })).json();
    await post(`/api/videos/${other.id}/phases/script/run`);
    await queue.idle();
    const art = (await detail(other.id)).artifacts.find((x) => x.kind === 'script')!;
    expect((await post(`/api/videos/${idea.id}/artifacts/${art.id}/approve`)).statusCode).toBe(404); // other video's artifact
    db.prepare(`UPDATE artifacts SET path = '/etc/passwd' WHERE id = ?`).run(art.id);
    expect((await app.inject({ url: `/api/artifacts/${art.id}/content` })).statusCode).toBe(403);
  });
});
