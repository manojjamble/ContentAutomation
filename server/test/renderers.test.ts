import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { VideoDetail } from '../../shared/types.ts';
import { assColor, toAss } from '../../renderers/ffmpeg/ass.ts';
import { kenBurns } from '../../renderers/ffmpeg/clips.ts';
import { blurPad } from '../../renderers/ffmpeg/outputs.ts';
import { buildApp } from '../src/app.ts';
import type { AssetInbox } from '../src/assets/inbox.ts';
import { openDb, type DB } from '../src/db/index.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import type { JobQueue } from '../src/jobs/queue.ts';
import { probeVideo } from '../src/media/ffmpeg.ts';
import { pickMusic } from '../src/media/music.ts';
import { bins, run } from '../src/media/proc.ts';
import { SilentTts } from '../src/media/tts.ts';
import { mockAssetPrompts } from '../src/phases/assetPrompts.ts';
import { mockReview } from '../src/phases/review.ts';
import { mockScript } from '../src/phases/script.ts';
import { MockRunner } from '../src/runner/mockRunner.ts';

const ff = (args: string[]) => run(bins.ffmpeg(), ['-y', '-v', 'error', ...args]);

describe('ffmpeg building blocks', () => {
  it('writes word-highlight ASS captions sized to the frame', () => {
    expect(assColor('#f59e0b')).toBe('&H000B9EF5');
    const ass = toAss([{ start: 0, end: 1.2, words: [{ text: 'hello', start: 0, end: 0.5 }, { text: 'world', start: 0.5, end: 1 }] }], { width: 1080, height: 1920, accent: '#ff0000' });
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:00.50,Cap,,0,0,0,,{\\c&H000000FF}HELLO{\\c&H00FFFFFF} WORLD');
    expect(ass).toContain('Dialogue: 0,0:00:00.50,0:00:01.20,Cap,,0,0,0,,HELLO {\\c&H000000FF}WORLD{\\c&H00FFFFFF}');
  });

  it('builds Ken Burns and blur-pad filters', () => {
    expect(kenBurns('zoom-in', 90, 1080, 1920)).toContain('zoompan=z=\'1+0.12*(on/89)\'');
    expect(kenBurns('pan-left', 90, 1080, 1920)).toContain('(1-(on/89))');
    expect(blurPad(1920, 1080)).toContain('gblur');
  });

  it('picks the same music track for a video every time', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-music-'));
    expect(pickMusic(dir, 'v1')).toBeNull();
    fs.mkdirSync(path.join(dir, 'music'));
    ['a.mp3', 'b.mp3', 'notes.txt'].forEach((f) => fs.writeFileSync(path.join(dir, 'music', f), ''));
    const pick = pickMusic(dir, 'v_abc');
    expect(pick).toMatch(/[ab]\.mp3$/);
    expect(pickMusic(dir, 'v_abc')).toBe(pick);
  });
});

describe('M6 renderers (real ffmpeg)', () => {
  let db: DB, app: FastifyInstance, queue: JobQueue, inbox: AssetInbox, tmp: string;

  async function setup() {
    db = openDb(':memory:');
    seedIfEmpty(db);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chops-m6-'));
    ({ app, queue, inbox } = await buildApp({
      db,
      dataDir: tmp,
      logDir: path.join(tmp, 'logs'),
      videoDir: (slug, id) => path.join(tmp, 'channels', slug, 'videos', id),
      channelDir: (slug) => path.join(tmp, 'channels', slug),
      probe: async () => null,
      tts: () => new SilentTts(),
      runners: { mock: new MockRunner({ 'script-writer': mockScript, 'originality-reviewer': mockReview, 'asset-prompt-writer': mockAssetPrompts }, 0) },
    }));
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { runner: 'mock', captionProvider: 'estimate' } });
  }
  afterEach(async () => {
    await app?.close();
    db?.close();
  });

  const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });
  const detail = async (id: string): Promise<VideoDetail> => (await app.inject({ url: `/api/videos/${id}` })).json();

  /** topic → script → approve → asset prompts; returns video id and its inbox. */
  async function toWaitingAssets(channel: string) {
    const v = (await post(`/api/channels/${channel}/videos`, { topic: 'The Great Emu War' })).json();
    await post(`/api/videos/${v.id}/phases/script/run`);
    await queue.idle();
    const s = (await detail(v.id)).artifacts.find((a) => a.kind === 'script')!;
    await post(`/api/videos/${v.id}/artifacts/${s.id}/approve`);
    await post(`/api/videos/${v.id}/phases/asset_prompts/run`);
    await queue.idle();
    return { id: v.id as string, inboxDir: inbox.status(v.id).inboxDir };
  }

  async function voiceAndAssemble(id: string) {
    await post(`/api/videos/${id}/phases/voice/run`);
    await queue.idle();
    expect((await detail(id)).status).toBe('VOICED');
    await post(`/api/videos/${id}/phases/assemble/run`);
    await queue.idle();
    const d = await detail(id);
    expect(d.jobs[0].error).toBeNull();
    expect(d.status).toBe('ASSEMBLED');
    return d;
  }

  it('image-voice: Ken Burns stills + voice + ducked music + captions, in 9:16 and 16:9', async () => {
    await setup();
    // A music track in the channel folder
    const musicDir = path.join(tmp, 'channels', 'tiny-history', 'music');
    fs.mkdirSync(musicDir, { recursive: true });
    await ff(['-f', 'lavfi', '-i', 'sine=frequency=330:duration=4', path.join(musicDir, 'bed.mp3')]);

    const { id, inboxDir } = await toWaitingAssets('tiny-history');
    for (let n = 1; n <= 5; n++) await ff(['-f', 'lavfi', '-i', `color=c=0x${n}0${n}0a0:s=720x1280`, '-frames:v', '1', path.join(inboxDir, `scene-0${n}.png`)]);
    await inbox.process(id);
    expect((await detail(id)).status).toBe('ASSETS_READY');

    const d = await voiceAndAssemble(id);
    expect(d.jobs[0].agent).toBe('ffmpeg-assembler');
    const render = d.artifacts.find((a) => a.kind === 'render')!;
    const voice = d.artifacts.find((a) => a.kind === 'voiceover')!;
    expect(render.meta).toMatchObject({ music: 'bed.mp3', motions: ['zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'zoom-in'] });
    const outs = render.meta.outputs as { aspect: string; file: string }[];
    expect(outs.map((o) => o.aspect)).toEqual(['9:16', '16:9']);
    for (const o of outs) {
      const info = await probeVideo(path.join(path.dirname(render.path), o.file));
      expect(info.hasAudio).toBe(true);
      expect(info.duration).toBeCloseTo(Number(voice.meta.totalSec), 0);
      expect([info.width, info.height]).toEqual(o.aspect === '9:16' ? [1080, 1920] : [1920, 1080]);
    }
    expect(fs.readdirSync(path.dirname(render.path)).filter((f) => f.startsWith('.work'))).toEqual([]); // scratch cleaned up
  }, 180000);

  it('character-speaking: clip-timed dialogue clips, clip audio as voice, intro, hard cuts', async () => {
    await setup();
    const brand = path.join(tmp, 'channels', 'nani-ki-kahaniyan', 'brand');
    fs.mkdirSync(brand, { recursive: true });
    await ff(['-f', 'lavfi', '-i', 'testsrc=size=720x1280:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=880', '-t', '1', '-pix_fmt', 'yuv420p', '-shortest', path.join(brand, 'intro.mp4')]);

    const { id, inboxDir } = await toWaitingAssets('nani-ki-kahaniyan');
    for (let n = 1; n <= 5; n++) {
      const audio = n === 3 ? [] : ['-f', 'lavfi', '-i', `sine=frequency=${200 + n * 50}`];
      await ff(['-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=24', ...audio, '-t', '2.5', '-pix_fmt', 'yuv420p', ...(audio.length ? ['-shortest'] : []), path.join(inboxDir, `scene-0${n}.mp4`)]);
    }
    await inbox.process(id);
    expect((await detail(id)).status).toBe('ASSETS_READY');

    const d = await voiceAndAssemble(id);
    const voice = d.artifacts.find((a) => a.kind === 'voiceover')!;
    expect(voice.meta.provider).toBe('clip audio');
    expect((voice.meta.timeline as { durationSec: number }[]).map((t) => t.durationSec)).toEqual([2.5, 2.5, 2.5, 2.5, 2.5]);
    const voiceJob = d.jobs.find((j) => j.phase === 'voice')!;
    const events = (await app.inject({ url: `/api/jobs/${voiceJob.id}/events` })).json();
    expect(events.some((e: any) => /scene-03 has no audio/.test(e.payload.message ?? ''))).toBe(true);

    const render = d.artifacts.find((a) => a.kind === 'render')!;
    expect(render.meta).toMatchObject({ transition: 'cut', branding: ['intro 1.0s'] });
    const info = await probeVideo(render.path);
    expect(info).toMatchObject({ width: 1080, height: 1920, hasAudio: true });
    expect(info.duration).toBeCloseTo(13.5, 0); // 1s intro + 5 × 2.5s
  }, 180000);

  it('cinematic: clip-timed Veo clips, TTS narration over ambient bed, crossfades, held frame for long lines', async () => {
    await setup();
    const v = (await post('/api/channels/tiny-history/videos', { topic: 'Pompeii', video_type: 'cinematic' })).json();
    await post(`/api/videos/${v.id}/phases/script/run`);
    await queue.idle();
    const s = (await detail(v.id)).artifacts.find((a) => a.kind === 'script')!;
    await post(`/api/videos/${v.id}/artifacts/${s.id}/approve`);
    await post(`/api/videos/${v.id}/phases/asset_prompts/run`);
    await queue.idle();
    const inboxDir = inbox.status(v.id).inboxDir;
    for (let n = 1; n <= 5; n++) {
      const dur = n === 2 ? '1' : '3'; // scene 2's narration (~1.5s) is longer than its clip
      await ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24', '-f', 'lavfi', '-i', 'anoisesrc=a=0.05', '-t', dur, '-pix_fmt', 'yuv420p', '-shortest', path.join(inboxDir, `scene-0${n}.mp4`)]);
    }
    await inbox.process(v.id);
    expect((await detail(v.id)).status).toBe('ASSETS_READY');

    const d = await voiceAndAssemble(v.id);
    const voice = d.artifacts.find((a) => a.kind === 'voiceover')!;
    const slots = (voice.meta.timeline as { durationSec: number; speechSec: number }[]);
    expect(voice.meta.provider).toBe('silent');
    expect(slots.map((t) => t.durationSec)).toEqual([3, +(slots[1].speechSec + 0.2).toFixed(3), 3, 3, 3]);
    expect(slots[1].durationSec).toBeGreaterThan(1);

    const render = d.artifacts.find((a) => a.kind === 'render')!;
    expect(render.meta).toMatchObject({ transition: 'fade 0.5s', ambientClips: 5 });
    const info = await probeVideo(render.path);
    expect(info).toMatchObject({ width: 1080, height: 1920, hasAudio: true }); // 16:9 clips cover-cropped into a short
    expect(info.duration).toBeCloseTo(Number(voice.meta.totalSec), 0);
    const assembleJob = d.jobs.find((j) => j.phase === 'assemble')!;
    const events = (await app.inject({ url: `/api/jobs/${assembleJob.id}/events` })).json();
    expect(events.some((e: any) => /last frame held/.test(e.payload.message ?? ''))).toBe(true);
  }, 180000);
});
