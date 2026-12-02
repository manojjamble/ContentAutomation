import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AssetStatus, RequiredAsset, VideoDetail } from '../../shared/types.ts';
import { getRenderer } from '../../renderers/index.ts';
import { buildApp } from '../src/app.ts';
import type { AssetInbox } from '../src/assets/inbox.ts';
import { parseAssetName, probeWarnings, sniff, validateAssetFile } from '../src/assets/validate.ts';
import { openDb, type DB } from '../src/db/index.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import type { JobQueue } from '../src/jobs/queue.ts';
import { mockAssetPrompts } from '../src/phases/assetPrompts.ts';
import { mockReview } from '../src/phases/review.ts';
import { mockScript } from '../src/phases/script.ts';
import { MockRunner } from '../src/runner/mockRunner.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64, 2)]);

const img = (n: number): RequiredAsset => ({
  id: `scene-0${n}`, scene: n, kind: 'image', source: 'flow', duration_sec: 5, aspect: '9:16', extensions: ['png', 'jpg', 'webp'], description: '',
});

let tmp: string;
const write = (name: string, data: Buffer) => {
  const f = path.join(tmp, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  return f;
};

describe('asset validation', () => {
  beforeEach(() => (tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-val-'))));

  it('sniffs file types from content', () => {
    expect(sniff(PNG)).toBe('png');
    expect(sniff(JPG)).toBe('jpg');
    expect(sniff(MP4)).toBe('mp4');
    expect(sniff(Buffer.from('RIFF0000WEBPVP8 '))).toBe('webp');
    expect(sniff(Buffer.from('hello world, not media'))).toBeNull();
  });

  it('normalizes scene file names', () => {
    expect(parseAssetName('Scene_1.PNG')).toEqual({ id: 'scene-01', ext: 'png' });
    expect(parseAssetName('scene 012.jpeg')).toEqual({ id: 'scene-12', ext: 'jpg' });
    expect(parseAssetName('scene-03.mp4')).toEqual({ id: 'scene-03', ext: 'mp4' });
    expect(parseAssetName('final_cut.mp4')).toBeNull();
  });

  it('validates name, plan membership, extension and content', () => {
    const plan = [img(1), img(2)];
    expect(validateAssetFile(write('scene-1.png', PNG), plan)).toMatchObject({ ok: true, canonical: 'scene-01.png' });
    expect(validateAssetFile(write('scene-02.JPG', JPG), plan)).toMatchObject({ ok: true, canonical: 'scene-02.jpg' });
    expect(validateAssetFile(write('photo.png', PNG), plan)).toMatchObject({ ok: false, error: expect.stringMatching(/Unexpected name/) });
    expect(validateAssetFile(write('scene-09.png', PNG), plan)).toMatchObject({ ok: false, error: expect.stringMatching(/isn't in the plan/) });
    expect(validateAssetFile(write('scene-01.mp4', MP4), plan)).toMatchObject({ ok: false, error: expect.stringMatching(/must be an image/) });
    expect(validateAssetFile(write('scene-02.png', Buffer.from('not really a png at all')), plan)).toMatchObject({ ok: false, error: expect.stringMatching(/Not a recognised/) });
    expect(validateAssetFile(write('x/scene-01.png', Buffer.alloc(0)), plan)).toMatchObject({ ok: false, error: 'File is empty' });
    expect(validateAssetFile(write('y/scene-01.png', JPG), plan)).toMatchObject({ ok: true, canonical: 'scene-01.jpg' }); // trust content over extension
  });

  it('warns on orientation and short clips', () => {
    const clip: RequiredAsset = { ...img(1), kind: 'video', source: 'veo', duration_sec: 8, extensions: ['mp4'] };
    expect(probeWarnings({ width: 1920, height: 1080, duration: 5 }, clip)).toHaveLength(2);
    expect(probeWarnings({ width: 1080, height: 1920, duration: 8 }, clip)).toEqual([]);
    expect(probeWarnings(null, clip)).toEqual([]);
  });

  it('renderers plan one asset per scene (none for remotion-only)', () => {
    const script = { title: 't', hook: 'h', format: 'short' as const, duration_sec: 20, retention_beats: [], cta: '', scenes: [1, 2].map((n) => ({ n, duration_sec: 10, visual: `v${n}`, on_screen_text: '', voiceover: '' })) };
    expect(getRenderer('image-voice').plan({ script, format: 'short' }).map((a) => [a.id, a.kind, a.aspect])).toEqual([['scene-01', 'image', '9:16'], ['scene-02', 'image', '9:16']]);
    expect(getRenderer('cinematic').plan({ script, format: 'long' })[0]).toMatchObject({ kind: 'video', source: 'veo', duration_sec: 8, aspect: '16:9' });
    expect(getRenderer('remotion-only').plan({ script, format: 'short' })).toEqual([]);
  });
});

describe('asset gate flow (M4)', () => {
  let db: DB, app: FastifyInstance, queue: JobQueue, inbox: AssetInbox;

  beforeEach(async () => {
    db = openDb(':memory:');
    seedIfEmpty(db);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-assets-'));
    ({ app, queue, inbox } = await buildApp({
      db,
      dataDir: tmp,
      logDir: path.join(tmp, 'logs'),
      videoDir: (slug, id) => path.join(tmp, 'channels', slug, 'videos', id),
      channelDir: (slug) => path.join(tmp, 'channels', slug),
      probe: async () => null,
      runners: {
        mock: new MockRunner({ 'script-writer': mockScript, 'originality-reviewer': mockReview, 'asset-prompt-writer': mockAssetPrompts }, 0),
      },
    }));
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { runner: 'mock' } });
  });
  afterEach(async () => {
    await app.close();
    db.close();
  });

  const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });
  const detail = async (id: string): Promise<VideoDetail> => (await app.inject({ url: `/api/videos/${id}` })).json();
  const assets = async (id: string): Promise<AssetStatus> => (await app.inject({ url: `/api/videos/${id}/assets` })).json();

  async function approvedVideo(channel: string) {
    const v = (await post(`/api/channels/${channel}/videos`, { topic: 'The Great Emu War' })).json();
    await post(`/api/videos/${v.id}/phases/script/run`);
    await queue.idle();
    const script = (await detail(v.id)).artifacts.find((a) => a.kind === 'script')!;
    await post(`/api/videos/${v.id}/artifacts/${script.id}/approve`);
    return v.id as string;
  }

  function multipart(files: { name: string; data: Buffer }[]) {
    const boundary = '----chops' + Math.random().toString(16).slice(2);
    const parts = files.map((f) =>
      Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        f.data,
        Buffer.from('\r\n'),
      ]),
    );
    return { payload: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
  }

  it('writes prompts, opens the gate, validates uploads and completes when all assets are in', async () => {
    const id = await approvedVideo('tiny-history'); // image-voice → Flow images
    expect((await post(`/api/videos/${id}/phases/asset_prompts/run`)).statusCode).toBe(201);
    await queue.idle();

    let d = await detail(id);
    expect(d.status).toBe('WAITING_ASSETS');
    expect(d.gate?.callToAction).toBe('Drop 5 Flow images named scene-01..05 — 0/5 ready, missing scene-01, scene-02, scene-03, scene-04, scene-05.');
    const vdir = path.join(tmp, 'channels', 'tiny-history', 'videos', id, 'assets');
    expect(fs.readFileSync(path.join(vdir, 'prompts.v1', 'scene-03.flow.txt'), 'utf8')).toMatch(/Mock prompt for scene-03/);
    expect(fs.existsSync(path.join(tmp, 'channels', 'tiny-history', 'style-sheet.json'))).toBe(true);
    expect((await app.inject({ url: '/api/needs-action' })).json()[0].callToAction).toMatch(/^Drop 5 Flow images/);

    // Upload: 2 good, 1 bad name, 1 wrong type
    const up = multipart([
      { name: 'Scene_1.png', data: PNG },
      { name: 'scene-02.jpg', data: JPG },
      { name: 'holiday.png', data: PNG },
      { name: 'scene-03.png', data: MP4 },
    ]);
    const res = (await app.inject({ method: 'POST', url: `/api/videos/${id}/assets`, ...up })).json();
    expect(res.accepted.map((a: any) => a.id)).toEqual(['scene-01', 'scene-02']);
    expect(res.problems.map((p: any) => p.file).sort()).toEqual(['holiday.png', 'scene-03.png']);
    let st = await assets(id);
    expect(st.missing).toEqual(['scene-03', 'scene-04', 'scene-05']);
    expect(st.inbox).toHaveLength(2);
    expect(fs.existsSync(path.join(vdir, 'ready', 'scene-01.png'))).toBe(true);

    // Serve with Range
    const ranged = await app.inject({ url: `/api/videos/${id}/assets/ready/scene-01.png`, headers: { range: 'bytes=0-7' } });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.rawPayload.equals(PNG.subarray(0, 8))).toBe(true);
    expect((await app.inject({ url: `/api/videos/${id}/assets/ready/..%2F..%2Fsecret` })).statusCode).toBe(404);

    // Remove the rejected file; replace scene-01 (old one archived, never overwritten)
    expect((await app.inject({ method: 'DELETE', url: `/api/videos/${id}/assets/inbox/holiday.png` })).statusCode).toBe(204);
    fs.unlinkSync(path.join(vdir, 'inbox', 'scene-03.png'));
    await app.inject({ method: 'POST', url: `/api/videos/${id}/assets`, ...multipart([{ name: 'scene-01.jpg', data: JPG }]) });
    expect(fs.readdirSync(path.join(vdir, 'ready', '.replaced'))).toHaveLength(1);
    st = await assets(id);
    expect(st.ready.find((r) => r.id === 'scene-01')?.file).toBe('scene-01.jpg');

    // Drop the rest straight into the folder → watcher accepts them and completes the gate
    await inbox.start(path.join(tmp, 'channels'), { stabilityMs: 50 });
    for (const n of [3, 4, 5]) fs.writeFileSync(path.join(vdir, 'inbox', `scene-0${n}.png`), PNG);
    for (let i = 0; i < 100 && (await detail(id)).status !== 'ASSETS_READY'; i++) await new Promise((r) => setTimeout(r, 50));
    d = await detail(id);
    expect(d.status).toBe('ASSETS_READY');
    expect(d.gate).toBeNull();
    st = await assets(id);
    expect(st.missing).toEqual([]);
    expect(st.inbox).toEqual([]);
    expect(d.artifacts.filter((a) => a.kind === 'asset')).toHaveLength(6);
  });

  it('reports accepted uploads even when the folder watcher processes them first', async () => {
    const id = await approvedVideo('tiny-history');
    await post(`/api/videos/${id}/phases/asset_prompts/run`);
    await queue.idle();
    await inbox.start(path.join(tmp, 'channels'), { stabilityMs: 1 });
    const res = (await app.inject({ method: 'POST', url: `/api/videos/${id}/assets`, ...multipart([{ name: 'scene-01.png', data: PNG }, { name: 'nope.png', data: PNG }]) })).json();
    expect(res.accepted.map((a: any) => a.id)).toEqual(['scene-01']);
    expect(res.problems.map((p: any) => p.file)).toEqual(['nope.png']);
  });

  it('rejects files before the asset gate opens', async () => {
    const v = (await post('/api/channels/tiny-history/videos', { topic: 'x' })).json();
    const res = (await app.inject({ method: 'POST', url: `/api/videos/${v.id}/assets`, ...multipart([{ name: 'scene-01.png', data: PNG }]) })).json();
    expect(res.accepted).toEqual([]);
    expect(res.problems[0].error).toMatch(/Asset prompts aren't ready/);
  });

  it('skips the asset gate for remotion-only videos', async () => {
    const id = await approvedVideo('byte-sized-ai'); // remotion-only
    await post(`/api/videos/${id}/phases/asset_prompts/run`);
    await queue.idle();
    const d = await detail(id);
    expect(d.status).toBe('ASSETS_READY');
    expect(d.jobs[0].status).toBe('succeeded');
  });
});
