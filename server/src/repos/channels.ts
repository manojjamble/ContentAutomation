import { z } from 'zod';
import { PLATFORMS, VIDEO_TYPES, type Channel, type ChannelSummary } from '../../../shared/types.ts';
import type { DB } from '../db/index.ts';

export const channelInputSchema = z.object({
  slug: z
    .string()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and single dashes'),
  name: z.string().min(1).max(120),
  niche: z.string().max(500).default(''),
  language: z.string().min(2).max(16).default('en'),
  platforms: z.array(z.enum(PLATFORMS)).default([]),
  brand_voice: z.string().max(20000).default(''),
  visual_style: z.string().max(20000).default(''),
  default_video_type: z.enum(VIDEO_TYPES).default('image-voice'),
  posting_schedule: z.string().max(500).default(''),
  tts_voice: z.string().max(100).regex(/^[A-Za-z0-9-]*$/, 'voice name like en-US-AndrewNeural').default(''),
});
export const channelPatchSchema = channelInputSchema.partial();
export type ChannelInputParsed = z.infer<typeof channelInputSchema>;

type Row = Omit<Channel, 'platforms'> & { platforms: string };

const toChannel = <T extends Row>(r: T): Omit<T, 'platforms'> & { platforms: Channel['platforms'] } => ({
  ...r,
  platforms: JSON.parse(r.platforms),
});

export class ChannelRepo {
  constructor(private db: DB) {}

  list(): ChannelSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM videos v WHERE v.channel_id = c.id) AS video_count,
           (SELECT v.title FROM videos v WHERE v.channel_id = c.id ORDER BY v.created_at DESC LIMIT 1) AS last_video_title,
           (SELECT MIN(v.scheduled_at) FROM videos v WHERE v.channel_id = c.id
              AND v.scheduled_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now')) AS next_scheduled_at,
           (SELECT COUNT(*) FROM jobs j WHERE j.channel_id = c.id AND j.status = 'running') AS jobs_running,
           (SELECT COUNT(*) FROM videos v WHERE v.channel_id = c.id
              AND v.status IN ('SCRIPTED','WAITING_ASSETS','PUBLISH_READY')) AS waiting_on_me
         FROM channels c ORDER BY c.name`,
      )
      .all() as (Row & Omit<ChannelSummary, keyof Channel>)[];
    return rows.map(toChannel) as ChannelSummary[];
  }

  get(idOrSlug: number | string): Channel | undefined {
    const col = typeof idOrSlug === 'number' || /^\d+$/.test(idOrSlug) ? 'id' : 'slug';
    const row = this.db.prepare(`SELECT * FROM channels WHERE ${col} = ?`).get(idOrSlug) as Row | undefined;
    return row && (toChannel(row) as Channel);
  }

  create(input: ChannelInputParsed): Channel {
    const info = this.db
      .prepare(
        `INSERT INTO channels (slug, name, niche, language, platforms, brand_voice, visual_style, default_video_type, posting_schedule, tts_voice)
         VALUES (@slug, @name, @niche, @language, @platforms, @brand_voice, @visual_style, @default_video_type, @posting_schedule, @tts_voice)`,
      )
      .run({ ...input, platforms: JSON.stringify(input.platforms) });
    return this.get(Number(info.lastInsertRowid))!;
  }

  update(id: number, patch: Partial<ChannelInputParsed>): Channel | undefined {
    const existing = this.get(id);
    if (!existing) return undefined;
    const merged = { ...existing, ...patch };
    this.db
      .prepare(
        `UPDATE channels SET slug=@slug, name=@name, niche=@niche, language=@language, platforms=@platforms,
           brand_voice=@brand_voice, visual_style=@visual_style, default_video_type=@default_video_type,
           posting_schedule=@posting_schedule, tts_voice=@tts_voice
         WHERE id=@id`,
      )
      .run({
        id,
        slug: merged.slug,
        name: merged.name,
        niche: merged.niche,
        language: merged.language,
        platforms: JSON.stringify(merged.platforms),
        brand_voice: merged.brand_voice,
        visual_style: merged.visual_style,
        default_video_type: merged.default_video_type,
        posting_schedule: merged.posting_schedule,
        tts_voice: merged.tts_voice,
      });
    return this.get(id);
  }

  delete(id: number): boolean {
    return this.db.prepare(`DELETE FROM channels WHERE id = ?`).run(id).changes > 0;
  }
}
