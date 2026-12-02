import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Script, VideoDetail } from '../../shared/types.ts';
import { fallbackSpec, mockComposer, parseComposer } from '../../renderers/remotion-only/assemble.ts';
import { buildApp } from '../src/app.ts';
import { openDb, type DB } from '../src/db/index.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import type { JobQueue } from '../src/jobs/queue.ts';
import { estimateWords, groupWords, toSrt } from '../src/media/captions.ts';
import { probeVideo } from '../src/media/ffmpeg.ts';
import { bins, run } from '../src/media/proc.ts';
import { RemotionService, type CompositionRenderer } from '../src/media/remotion.ts';
import { SilentTts, voiceFor } from '../src/media/tts.ts';
import { mockAssetPrompts } from '../src/phases/assetPrompts.ts';
import { mockMetadata } from '../src/phases/publish.ts';
import { mockReview } from '../src/phases/review.ts';
import { mockScript } from '../src/phases/script.ts';
import { buildTimeline } from '../src/phases/voice.ts';
import { MockRunner } from '../src/runner/mockRunner.ts';

const script = (vo: string[]): Script => ({
  title: 'T', hook: 'h', format: 'short', duration_sec: 20, retention_beats: [], cta: '',
  scenes: vo.map((v, i) => ({ n: i + 1, duration_sec: 4, visual: 'v', on_screen_text: `Text ${i + 1}`, voiceover: v })),
});

describe('timeline and captions', () => {
  it('sizes scenes to their speech, keeping planned length for silent scenes', () => {
    const t = buildTimeline(script(['a b c', '', 'd']), new Map([[1, 2.0], [3, 0.5]]));
    expect(t).toEqual([
      { n: 1, startSec: 0, durationSec: 2.4, speechSec: 2 },
      { n: 2, startSec: 2.4, durationSec: 4, speechSec: 0 },
      { n: 3, startSec: 6.4, durationSec: 1.5, speechSec: 0.5 }, // min scene length
    ]);
  });

  it('estimates word timings inside each spoken span', () => {
    const w = estimateWords([{ n: 1, startSec: 1, speechSec: 2, text: 'hello big world' }]);
    expect(w.map((x) => x.text)).toEqual(['hello', 'big', 'world']);
    expect(w[0].start).toBe(1);
    expect(w[2].end).toBeCloseTo(3, 2);
  });

  it('groups words into short segments, breaking on sentence ends and pauses', () => {
    const words = ['One', 'two', 'three', 'four.', 'Five', 'six'].map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.3 }));
    words[5] = { text: 'six', start: 4, end: 4.3 }; // long pause before "six"
    const segs = groupWords(words, { maxWords: 3, maxChars: 18 });
    expect(segs.map((s) => s.words.map((w) => w.text).join(' '))).toEqual(['One two three', 'four.', 'Five', 'six']);
    expect(segs[0].end).toBeLessThanOrEqual(segs[1].start);
    expect(toSrt(segs.slice(0, 1))).toBe('1\n00:00:00,000 --> 00:00:01,200\nOne two three\n');
  });

  it('picks a voice by channel language unless overridden', () => {
    expect(voiceFor('hi')).toBe('hi-IN-SwaraNeural');
    expect(voiceFor('en-GB')).toBe('en-US-AndrewNeural');
    expect(voiceFor('en', 'en-GB-RyanNeural')).toBe('en-GB-RyanNeural');
    expect(voiceFor('xx')).toBe('en-US-EmmaMultilingualNeural');
  });
});

describe('remotion-composer output', () => {
  it('validates each scene and falls back to on-screen text for bad ones', () => {
    const s = script(['a', 'b', 'c']);
    const text = '```json\n' + JSON.stringify({ scenes: [{ n: 1, spec: { type: 'big_number', value: '73%', label: 'of devs' } }, { n: 2, spec: { type: 'bar_chart', bars: [] } }] }) + '\n```';
    const out = parseComposer(text, s);
    expect(out.specs.map((x) => x.spec.type)).toEqual(['big_number', 'kinetic', 'kinetic']);
    expect(out.warnings).toEqual(['Scene 2: invalid spec — using on-screen text', 'Scene 3: no spec — using on-screen text']);
    expect(fallbackSpec(s.scenes[0])).toEqual({ type: 'kinetic', lines: ['Text 1'] });
    expect(parseComposer(mockComposer('### Scene 1\n### Scene 2'), script(['a', 'b'])).theme?.accent).toBe('#f59e0b');
  });
});

/** Fake Remotion: a silent test-pattern video of the composition's length. */
const fakeCompositions: CompositionRenderer = {
  async render({ props, out }) {
    const scenes = props.scenes as { startSec: number; durationSec: number }[];
    const dur = Math.max(...scenes.map((s) => s.startSec + s.durationSec));
    await run(bins.ffmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${props.width}x${props.height}:rate=30`, '-t', dur.toFixed(3), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', out]);
  },
};

describe('M5 pipeline: voice → captions → render (remotion-only)', () => {
  let db: DB, app: FastifyInstance, queue: JobQueue, tmp: string;
  const realRemotion = !!process.env.REMOTION_BROWSER;

  async function setup(compositions: CompositionRenderer) {
    db = openDb(':memory:');
    seedIfEmpty(db);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-m5-'));
    ({ app, queue } = await buildApp({
      db,
      dataDir: tmp,
      logDir: path.join(tmp, 'logs'),
      videoDir: (slug, id) => path.join(tmp, 'channels', slug, 'videos', id),
      channelDir: (slug) => path.join(tmp, 'channels', slug),
      probe: async () => null,
      compositions,
      tts: () => new SilentTts(),
      runners: {
        mock: new MockRunner({ 'script-writer': mockScript, 'originality-reviewer': mockReview, 'asset-prompt-writer': mockAssetPrompts, 'remotion-composer': mockComposer, 'metadata-writer': mockMetadata }, 0),
      },
    }));
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { runner: 'mock', captionProvider: 'auto' } });
  }
  afterEach(async () => {
    await app.close();
    db.close();
    delete process.env.PYTHON_BIN;
  });

  const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });
  const detail = async (id: string): Promise<VideoDetail> => (await app.inject({ url: `/api/videos/${id}` })).json();

  async function toAssetsReady() {
    const v = (await post('/api/channels/byte-sized-ai/videos', { topic: 'Prompt caching explained' })).json();
    await post(`/api/videos/${v.id}/phases/script/run`);
    await queue.idle();
    const s = (await detail(v.id)).artifacts.find((a) => a.kind === 'script')!;
    await post(`/api/videos/${v.id}/artifacts/${s.id}/approve`);
    await post(`/api/videos/${v.id}/phases/asset_prompts/run`);
    await queue.idle();
    expect((await detail(v.id)).status).toBe('ASSETS_READY');
    return v.id as string;
  }

  async function runFull() {
    process.env.PYTHON_BIN = '/nonexistent/python'; // force the Whisper → estimate fallback deterministically
    const id = await toAssetsReady();
    expect((await post(`/api/videos/${id}/phases/voice/run`)).statusCode).toBe(201);
    await queue.idle();
    let d = await detail(id);
    expect(d.jobs[0]).toMatchObject({ phase: 'voice', status: 'succeeded' });
    expect(d.status).toBe('VOICED');
    const voice = d.artifacts.find((a) => a.kind === 'voiceover')!;
    const captions = d.artifacts.find((a) => a.kind === 'captions')!;
    expect(captions.meta.provider).toBe('estimate');
    const events = (await app.inject({ url: `/api/jobs/${d.jobs[0].id}/events` })).json();
    expect(events.some((e: any) => /Whisper unavailable/.test(e.payload.message ?? ''))).toBe(true);
    const timeline = voice.meta.timeline as { durationSec: number }[];
    expect(timeline).toHaveLength(5);

    expect((await post(`/api/videos/${id}/phases/assemble/run`)).statusCode).toBe(201);
    await queue.idle();
    d = await detail(id);
    expect(d.jobs[0]).toMatchObject({ phase: 'assemble', agent: 'remotion-composer' });
    expect(d.jobs[0].error).toBeNull();
    expect(d.status).toBe('ASSEMBLED');
    const render = d.artifacts.find((a) => a.kind === 'render')!;
    const info = await probeVideo(render.path);
    expect(info).toMatchObject({ width: 1080, height: 1920, hasAudio: true });
    expect(info.duration).toBeCloseTo(Number(voice.meta.totalSec), 0);
    expect(fs.existsSync(path.join(tmp, 'channels', 'byte-sized-ai', 'remotion-theme.json'))).toBe(true);

    const rel = path.relative(path.join(tmp, 'channels', 'byte-sized-ai', 'videos', id), render.path);
    const res = await app.inject({ url: `/api/videos/${id}/files/${rel}`, headers: { range: 'bytes=0-99' } });
    expect(res.statusCode).toBe(206);
    expect((await app.inject({ url: `/api/videos/${id}/files/..%2F..%2F..%2Fetc%2Fpasswd` })).statusCode).toBe(404);
    return render.path;
  }

  it('produces a captioned mp4 with voice (fake renderer)', async () => {
    await setup(fakeCompositions);
    await runFull();
  }, 60000);

  it.skipIf(!realRemotion)('renders with real Remotion (set REMOTION_BROWSER)', async () => {
    await setup(new RemotionService());
    const file = await runFull();
    console.log('Remotion render:', file);
  }, 300000);

  it('QA → publish folder → mark published (M7)', async () => {
    await setup(fakeCompositions);
    await runFull();
    const id = (await app.inject({ url: '/api/channels/byte-sized-ai/videos' })).json()[0].id as string;

    // Force a QA failure: make the voice timeline disagree with the render by 5s
    const voice = (await detail(id)).artifacts.find((a) => a.kind === 'voiceover')!;
    db.prepare(`UPDATE artifacts SET meta = json_set(meta, '$.totalSec', ?) WHERE id = ?`).run(Number(voice.meta.totalSec) + 5, voice.id);
    await post(`/api/videos/${id}/phases/qa/run`);
    await queue.idle();
    let d = await detail(id);
    expect(d.status).toBe('ASSEMBLED');
    expect(d.gate?.title).toBe('QA found problems');
    expect((await app.inject({ url: '/api/needs-action' })).json().some((n: any) => n.video_id === id && n.callToAction === 'QA found problems')).toBe(true);
    const qa = (await app.inject({ url: `/api/artifacts/${d.artifacts.find((a) => a.kind === 'qa')!.id}/content` })).json();
    expect(qa.checks.find((c: any) => c.id === 'duration-timeline').status).toBe('fail');
    expect(qa.checks.find((c: any) => c.id === 'silence').detail).toMatch(/silent placeholder/);

    // Accept anyway needs a reason
    expect((await post(`/api/videos/${id}/accept-qa`, {})).statusCode).toBe(400);
    expect((await post(`/api/videos/${id}/accept-qa`, { note: 'testing' })).json().status).toBe('QA_PASSED');

    // Publish: metadata per platform + folder
    await post(`/api/videos/${id}/phases/publish/run`);
    await queue.idle();
    d = await detail(id);
    expect(d.jobs[0]).toMatchObject({ phase: 'publish', agent: 'metadata-writer', status: 'succeeded' });
    expect(d.status).toBe('PUBLISH_READY');
    expect(d.gate?.title).toMatch(/Upload/);
    const meta = d.artifacts.find((a) => a.kind === 'metadata')!;
    const pkg = (await app.inject({ url: `/api/artifacts/${meta.id}/content` })).json();
    expect(pkg.platforms.map((p: any) => p.surface)).toEqual(['YouTube Shorts', 'Instagram Reels']);
    const files = fs.readdirSync(pkg.dir).sort();
    expect(files).toEqual(expect.arrayContaining(['youtube.txt', 'instagram.txt', 'metadata.json', 'thumbnail.jpg']));
    expect(files.some((f) => f.endsWith('.9x16.mp4'))).toBe(true);
    expect(files.some((f) => f.endsWith('.srt'))).toBe(true);
    expect(fs.readFileSync(`${pkg.dir}/instagram.txt`, 'utf8')).toMatch(/CAPTION[\s\S]*#history/);

    // Mark published with URLs
    expect((await post(`/api/videos/${id}/published`, { youtube: 'not a url' })).statusCode).toBe(400);
    d = (await post(`/api/videos/${id}/published`, { youtube: 'https://youtube.com/shorts/abc', instagram: '' })).json();
    expect(d).toMatchObject({ status: 'PUBLISHED', published_urls: { youtube: 'https://youtube.com/shorts/abc' } });
    expect(d.published_at).toBeTruthy();
    expect(d.actions).toEqual([]);
  }, 90000);

  it('every video type can plan and assemble', async () => {
    const { RENDERERS } = await import('../../renderers/index.ts');
    for (const r of Object.values(RENDERERS)) expect(typeof r.assemble).toBe('function');
    await setup(fakeCompositions);
    const v = (await post('/api/channels/nani-ki-kahaniyan/videos', { topic: 'x', video_type: 'cinematic' })).json();
    db.prepare(`UPDATE videos SET status='VOICED' WHERE id=?`).run(v.id);
    expect((await detail(v.id)).actions.find((a) => a.phase === 'assemble')).toMatchObject({ available: true });
  });
});
