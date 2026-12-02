import type { Video, VideoStatus } from '../../../shared/types.ts';
import type { DB } from '../db/index.ts';
import { newId } from '../jobs/repo.ts';

type Row = Omit<Video, 'topic_brief' | 'published_urls'> & { topic_brief: string; published_urls: string };
const toVideo = (r: Row): Video => ({ ...r, topic_brief: JSON.parse(r.topic_brief), published_urls: JSON.parse(r.published_urls || '{}') });

export type NewVideo = Pick<Video, 'channel_id' | 'title' | 'topic' | 'video_type' | 'format' | 'topic_brief' | 'status'>;

export class VideoRepo {
  constructor(private db: DB) {}

  create(v: NewVideo): Video {
    const id = newId('v');
    this.db
      .prepare(
        `INSERT INTO videos (id, channel_id, title, topic, video_type, format, topic_brief, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, v.channel_id, v.title, v.topic, v.video_type, v.format, JSON.stringify(v.topic_brief), v.status, new Date().toISOString());
    return this.get(id)!;
  }

  get(id: string): Video | undefined {
    const r = this.db.prepare(`SELECT * FROM videos WHERE id = ?`).get(id) as Row | undefined;
    return r && toVideo(r);
  }

  listByChannel(channelId: number): Video[] {
    return (this.db.prepare(`SELECT * FROM videos WHERE channel_id = ? ORDER BY created_at DESC`).all(channelId) as Row[]).map(toVideo);
  }

  listByStatus(statuses: VideoStatus[]): (Video & { channel_slug: string; channel_name: string })[] {
    const q = statuses.map(() => '?').join(',');
    return (
      this.db
        .prepare(
          `SELECT v.*, c.slug AS channel_slug, c.name AS channel_name FROM videos v JOIN channels c ON c.id = v.channel_id
           WHERE v.status IN (${q}) ORDER BY v.created_at`,
        )
        .all(...statuses) as (Row & { channel_slug: string; channel_name: string })[]
    ).map((r) => ({ ...toVideo(r), channel_slug: r.channel_slug, channel_name: r.channel_name }));
  }

  update(
    id: string,
    patch: Partial<Pick<Video, 'title' | 'topic' | 'video_type' | 'format' | 'scheduled_at' | 'status' | 'current_phase' | 'published_at' | 'published_urls'>>,
  ) {
    const keys = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined);
    if (!keys.length) return this.get(id);
    const values: Record<string, unknown> = { ...patch, id };
    if (patch.published_urls) values.published_urls = JSON.stringify(patch.published_urls);
    this.db.prepare(`UPDATE videos SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run(values);
    return this.get(id);
  }

  delete(id: string): boolean {
    return this.db.prepare(`DELETE FROM videos WHERE id = ?`).run(id).changes > 0;
  }
}
