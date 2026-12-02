import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { openDb, type DB } from '../src/db/index.ts';
import { migrations } from '../src/db/migrations.ts';
import { seedIfEmpty } from '../src/db/seed.ts';

let db: DB;
let app: FastifyInstance;

beforeEach(async () => {
  db = openDb(':memory:');
  ({ app } = await buildApp({ db }));
});
afterEach(async () => {
  await app.close();
  db.close();
});

describe('migrations', () => {
  it('sets user_version to the number of migrations and is idempotent', () => {
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`).all();
    expect(tables.map((t: any) => t.name)).toEqual(
      expect.arrayContaining(['artifacts', 'channels', 'events', 'jobs', 'videos']),
    );
  });
});

describe('seed', () => {
  it('seeds 3 channels once', () => {
    expect(seedIfEmpty(db)).toBe(3);
    expect(seedIfEmpty(db)).toBe(0);
  });
});

describe('channels API', () => {
  const body = { slug: 'test-chan', name: 'Test', platforms: ['youtube'] };

  it('creates, reads, updates and deletes a channel', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/channels', payload: body });
    expect(created.statusCode).toBe(201);
    const ch = created.json();
    expect(ch).toMatchObject({ slug: 'test-chan', platforms: ['youtube'], default_video_type: 'image-voice' });

    const bySlug = await app.inject({ url: '/api/channels/test-chan' });
    expect(bySlug.json().id).toBe(ch.id);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/channels/${ch.id}`,
      payload: { brand_voice: '# Voice', platforms: ['instagram', 'facebook'] },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ brand_voice: '# Voice', platforms: ['instagram', 'facebook'], name: 'Test' });

    const list = await app.inject({ url: '/api/channels' });
    expect(list.json()[0]).toMatchObject({ video_count: 0, jobs_running: 0, waiting_on_me: 0 });

    expect((await app.inject({ method: 'DELETE', url: `/api/channels/${ch.id}` })).statusCode).toBe(204);
    expect((await app.inject({ url: `/api/channels/${ch.id}` })).statusCode).toBe(404);
  });

  it('rejects invalid input and duplicate slugs', async () => {
    const bad = await app.inject({ method: 'POST', url: '/api/channels', payload: { slug: 'Bad Slug', name: '' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('Validation failed');

    await app.inject({ method: 'POST', url: '/api/channels', payload: body });
    const dup = await app.inject({ method: 'POST', url: '/api/channels', payload: body });
    expect(dup.statusCode).toBe(409);
  });
});
