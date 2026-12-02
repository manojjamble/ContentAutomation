import type { DB } from '../db/index.ts';

export interface AgentStats {
  agent: string;
  jobs: number;
  succeeded: number;
  failed: number;
  avg_ms: number | null;
  total_ms: number;
  cost: number;
}

/** Usage/duration stats from the jobs table (cost = agent-reported estimate; notional on a subscription). */
export class StatsRepo {
  constructor(private db: DB) {}

  summary(days = 14) {
    const since = new Date(Date.now() - days * 86400_000).toISOString();
    const byAgent = this.db
      .prepare(
        `SELECT agent, COUNT(*) AS jobs,
                SUM(status = 'succeeded') AS succeeded, SUM(status = 'failed') AS failed,
                AVG(CASE WHEN status = 'succeeded' THEN duration_ms END) AS avg_ms,
                COALESCE(SUM(duration_ms), 0) AS total_ms, COALESCE(SUM(cost_estimate), 0) AS cost
         FROM jobs WHERE created_at >= ? GROUP BY agent ORDER BY total_ms DESC`,
      )
      .all(since) as AgentStats[];
    const byChannel = this.db
      .prepare(
        `SELECT c.name AS channel, c.slug, COUNT(j.id) AS jobs, COALESCE(SUM(j.duration_ms), 0) AS total_ms,
                COALESCE(SUM(j.cost_estimate), 0) AS cost
         FROM channels c LEFT JOIN jobs j ON j.channel_id = c.id AND j.created_at >= ?
         GROUP BY c.id ORDER BY total_ms DESC`,
      )
      .all(since);
    const daily = this.db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS jobs, SUM(status = 'failed') AS failed,
                COALESCE(SUM(duration_ms), 0) AS total_ms, COALESCE(SUM(cost_estimate), 0) AS cost
         FROM jobs WHERE created_at >= ? GROUP BY day ORDER BY day`,
      )
      .all(since);
    const videosByStatus = this.db.prepare(`SELECT status, COUNT(*) AS n FROM videos GROUP BY status`).all() as { status: string; n: number }[];
    const published = this.db
      .prepare(
        `SELECT SUM(published_at >= ?) AS last7, SUM(published_at >= ?) AS last30,
                AVG((julianday(published_at) - julianday(created_at)) * 24) AS avg_hours_to_publish
         FROM videos WHERE published_at IS NOT NULL`,
      )
      .get(new Date(Date.now() - 7 * 86400_000).toISOString(), new Date(Date.now() - 30 * 86400_000).toISOString());
    return { days, byAgent, byChannel, daily, videosByStatus, published };
  }

  /** Videos with a date (not yet published, or published in the last 7 days) + ready-but-unscheduled ones. */
  schedule() {
    const cols = `v.id, v.title, v.status, v.video_type, v.format, v.scheduled_at, v.published_at, v.channel_id, c.name AS channel_name, c.slug AS channel_slug, c.posting_schedule`;
    const scheduled = this.db
      .prepare(
        `SELECT ${cols} FROM videos v JOIN channels c ON c.id = v.channel_id
         WHERE v.scheduled_at IS NOT NULL AND (v.status != 'PUBLISHED' OR v.published_at >= ?)
         ORDER BY v.scheduled_at`,
      )
      .all(new Date(Date.now() - 7 * 86400_000).toISOString());
    const unscheduled = this.db
      .prepare(
        `SELECT ${cols} FROM videos v JOIN channels c ON c.id = v.channel_id
         WHERE v.scheduled_at IS NULL AND v.status IN ('QA_PASSED', 'PUBLISH_READY', 'ASSEMBLED')
         ORDER BY v.created_at`,
      )
      .all();
    return { scheduled, unscheduled };
  }
}
