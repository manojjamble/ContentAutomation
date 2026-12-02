import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db/index.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import type { Script } from '../../shared/types.ts';
import { evaluateQa, speechMatch, verdictOf, type MediaFacts } from '../src/phases/qa.ts';
import { finalizeMetadata, LIMITS, pasteText, surfacesFor } from '../src/phases/publish.ts';

const facts = (o: Partial<MediaFacts> = {}): MediaFacts => ({
  file: 'v.mp4', width: 1080, height: 1920, duration: 30, vcodec: 'h264', pixfmt: 'yuv420p', fps: 30, acodec: 'aac', sampleRate: 48000,
  lufs: -14.2, truePeak: -1.6, silences: [], ...o,
});
const script: Script = { title: 't', hook: 'h', format: 'short', duration_sec: 30, retention_beats: [], cta: '', scenes: [{ n: 1, duration_sec: 30, visual: '', on_screen_text: '', voiceover: 'The emu war was lost by the army' }] };
const base = {
  video: { format: 'short' as const, video_type: 'image-voice' as const },
  expectedDuration: 30,
  captions: { provider: 'whisper', segments: [{ start: 0, end: 2, words: 'the emu war was lost by the army'.split(' ').map((text, i) => ({ text, start: i * 0.2, end: i * 0.2 + 0.2 })) }] },
  script,
  assets: { required: [{ id: 'scene-01' }] as never, missing: [], ready: [{ id: 'scene-01', file: 'scene-01.png', bytes: 1, artifactId: 1, warnings: [] }] },
  voiceIsPlaceholder: false,
};

describe('QA checklist', () => {
  it('passes a clean render', () => {
    const checks = evaluateQa({ ...base, outputs: [{ aspect: '9:16', facts: facts() }, { aspect: '16:9', facts: facts({ width: 1920, height: 1080 }) }] });
    expect(verdictOf(checks)).toBe('pass');
    expect(checks.map((c) => c.id)).toEqual(expect.arrayContaining(['format-9:16', 'format-16:9', 'loudness', 'peak', 'captions-sync', 'assets']));
  });

  it('flags real problems', () => {
    const checks = evaluateQa({
      ...base,
      assets: { ...base.assets, missing: ['scene-02'] },
      outputs: [{ aspect: '9:16', facts: facts({ width: 720, duration: 75, lufs: -20, truePeak: 0.4, silences: [{ start: 3, end: 6 }] }) }],
    });
    const by = Object.fromEntries(checks.map((c) => [c.id, c.status]));
    expect(by).toMatchObject({ 'format-9:16': 'fail', 'duration-platform': 'warn', 'duration-timeline': 'fail', loudness: 'fail', peak: 'fail', silence: 'warn', assets: 'fail' });
    expect(verdictOf(checks)).toBe('fail');
  });

  it('measures caption/script agreement and treats estimated timing as a warning', () => {
    expect(speechMatch('The emu war was lost', 'the EMU war, was lost!')).toBe(1);
    expect(speechMatch('one two three four', 'one two')).toBe(0.5);
    const est = evaluateQa({ ...base, captions: { ...base.captions, provider: 'estimate' }, outputs: [{ aspect: '9:16', facts: facts() }] });
    expect(est.find((c) => c.id === 'captions-sync')?.status).toBe('warn');
    const bad = evaluateQa({ ...base, captions: { provider: 'whisper', segments: [{ start: 0, end: 1, words: [{ text: 'banana', start: 0, end: 1 }] }] }, outputs: [{ aspect: '9:16', facts: facts() }] });
    expect(bad.find((c) => c.id === 'captions-sync')?.status).toBe('fail');
  });
});

describe('per-platform metadata', () => {
  const surfaces = surfacesFor({ platforms: ['youtube', 'instagram', 'facebook'] }, { format: 'short' });
  const files = { '9:16': 'clip.9x16.mp4' };

  it('maps platforms to surfaces and aspects', () => {
    expect(surfaces.map((s) => [s.surface, s.aspect])).toEqual([['YouTube Shorts', '9:16'], ['Instagram Reels', '9:16'], ['Facebook Reels', '9:16']]);
    expect(surfacesFor({ platforms: ['youtube'] }, { format: 'long' })[0]).toMatchObject({ surface: 'YouTube', aspect: '16:9' });
  });

  it('enforces limits, strips # and drops titles where platforms have none', () => {
    const { platforms, warnings } = finalizeMetadata(
      {
        platforms: [
          { platform: 'youtube', title: 'word '.repeat(40), description: 'yt', hashtags: ['#history', 'history'], tags: ['a'] },
          { platform: 'instagram', title: 'ignored', description: 'x'.repeat(2500), hashtags: ['emu'], tags: ['nope'] },
          { platform: 'facebook', title: '', description: 'fb', hashtags: [], tags: [] },
        ],
      },
      surfaces,
      files,
    );
    expect(platforms[0].title.length).toBeLessThanOrEqual(LIMITS.youtubeTitle);
    expect(platforms[0].hashtags).toEqual(['history']);
    expect(platforms[1]).toMatchObject({ title: '', tags: [], file: 'clip.9x16.mp4' });
    expect(platforms[1].description.length + ' #emu'.length).toBeLessThanOrEqual(LIMITS.instagramCaption);
    expect(warnings).toEqual(expect.arrayContaining(['YouTube title shortened to 100 chars', 'Instagram caption shortened to fit 2,200 chars with hashtags']));
    expect(pasteText(platforms[1])).toContain('CAPTION');
  });

  it('requires every platform and warns on copy-paste', () => {
    expect(() => finalizeMetadata({ platforms: [] }, surfaces, files)).toThrow(/youtube/);
    const same = { description: 'same', hashtags: [], tags: [], title: 'T' };
    const { warnings } = finalizeMetadata({ platforms: (['youtube', 'instagram', 'facebook'] as const).map((platform) => ({ platform, ...same })) }, surfaces, files);
    expect(warnings.filter((w) => /identical copy/.test(w))).toHaveLength(3);
  });
});

describe('schedule and stats API', () => {
  it('lists scheduled/unscheduled videos and aggregates job stats', async () => {
    const db = openDb(':memory:');
    seedIfEmpty(db);
    const { app } = await buildApp({ db });
    const ch = db.prepare(`SELECT id FROM channels WHERE slug='tiny-history'`).get() as { id: number };
    const ins = db.prepare(`INSERT INTO videos (id, channel_id, title, video_type, status, scheduled_at) VALUES (?, ?, ?, 'image-voice', ?, ?)`);
    ins.run('v1', ch.id, 'Planned', 'PUBLISH_READY', new Date(Date.now() + 86400_000).toISOString());
    ins.run('v2', ch.id, 'Ready', 'QA_PASSED', null);
    ins.run('v3', ch.id, 'Draft', 'SCRIPTED', null);
    db.prepare(`INSERT INTO jobs (id, channel_id, phase, agent, status, duration_ms, cost_estimate, created_at) VALUES ('j1', ?, 'script', 'script-writer', 'succeeded', 4000, 0.02, ?), ('j2', ?, 'script', 'script-writer', 'failed', 1000, NULL, ?)`)
      .run(ch.id, new Date().toISOString(), ch.id, new Date().toISOString());

    const sched = (await app.inject({ url: '/api/schedule' })).json();
    expect(sched.scheduled.map((v: any) => v.title)).toEqual(['Planned']);
    expect(sched.unscheduled.map((v: any) => v.title)).toEqual(['Ready']);
    expect(sched.scheduled[0].posting_schedule).toBe('Mon/Wed/Fri 18:00');

    const stats = (await app.inject({ url: '/api/stats?days=7' })).json();
    expect(stats.byAgent[0]).toMatchObject({ agent: 'script-writer', jobs: 2, succeeded: 1, failed: 1, avg_ms: 4000, total_ms: 5000, cost: 0.02 });
    expect(stats.byChannel.find((c: any) => c.slug === 'tiny-history').jobs).toBe(2);
    expect(stats.daily).toHaveLength(1);
    await app.close();
  });
});
