import type { Artifact, ArtifactKind } from '../../../shared/types.ts';
import type { DB } from '../db/index.ts';

type Row = Omit<Artifact, 'approved' | 'rejected' | 'meta'> & { approved: number; rejected: number; meta: string };
const toArtifact = (r: Row): Artifact => ({ ...r, approved: !!r.approved, rejected: !!r.rejected, meta: JSON.parse(r.meta) });

export class ArtifactRepo {
  constructor(private db: DB) {}

  nextVersion(videoId: string, kind: ArtifactKind): number {
    const r = this.db.prepare(`SELECT MAX(version) AS v FROM artifacts WHERE video_id = ? AND kind = ?`).get(videoId, kind) as { v: number | null };
    return (r.v ?? 0) + 1;
  }

  /** Insert a new version. Pass `version` to pin it (e.g. review vN belongs to script vN). */
  add(a: { videoId: string; kind: ArtifactKind; path: string; meta?: Record<string, unknown>; version?: number }): Artifact {
    const version = a.version ?? this.nextVersion(a.videoId, a.kind);
    const info = this.db
      .prepare(`INSERT INTO artifacts (video_id, kind, path, version, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(a.videoId, a.kind, a.path, version, JSON.stringify(a.meta ?? {}), new Date().toISOString());
    return this.get(Number(info.lastInsertRowid))!;
  }

  get(id: number): Artifact | undefined {
    const r = this.db.prepare(`SELECT * FROM artifacts WHERE id = ?`).get(id) as Row | undefined;
    return r && toArtifact(r);
  }

  list(videoId: string, kind?: ArtifactKind): Artifact[] {
    const rows = kind
      ? this.db.prepare(`SELECT * FROM artifacts WHERE video_id = ? AND kind = ? ORDER BY version DESC`).all(videoId, kind)
      : this.db.prepare(`SELECT * FROM artifacts WHERE video_id = ? ORDER BY kind, version DESC`).all(videoId);
    return (rows as Row[]).map(toArtifact);
  }

  latest(videoId: string, kind: ArtifactKind): Artifact | undefined {
    return this.list(videoId, kind)[0];
  }

  approved(videoId: string, kind: ArtifactKind): Artifact | undefined {
    return this.list(videoId, kind).find((a) => a.approved);
  }

  /** Exactly one approved version per (video, kind). */
  approve(id: number): Artifact {
    const a = this.get(id)!;
    this.db.transaction(() => {
      this.db.prepare(`UPDATE artifacts SET approved = 0 WHERE video_id = ? AND kind = ?`).run(a.video_id, a.kind);
      this.db.prepare(`UPDATE artifacts SET approved = 1, rejected = 0 WHERE id = ?`).run(id);
    })();
    return this.get(id)!;
  }

  reject(id: number, notes: string): Artifact {
    this.db.prepare(`UPDATE artifacts SET approved = 0, rejected = 1, notes = ? WHERE id = ?`).run(notes, id);
    return this.get(id)!;
  }

  clearApproval(videoId: string, kind: ArtifactKind) {
    this.db.prepare(`UPDATE artifacts SET approved = 0 WHERE video_id = ? AND kind = ?`).run(videoId, kind);
  }

  /** Latest script per *other* video of the channel (approved version preferred), newest videos first. */
  recentChannelScripts(channelId: number, excludeVideoId: string, limit = 20): Artifact[] {
    const rows = this.db
      .prepare(
        `SELECT a.* FROM artifacts a JOIN videos v ON v.id = a.video_id
         WHERE v.channel_id = ? AND a.video_id != ? AND a.kind = 'script'
         ORDER BY v.created_at DESC, a.approved DESC, a.version DESC`,
      )
      .all(channelId, excludeVideoId) as Row[];
    const seen = new Set<string>();
    const out: Artifact[] = [];
    for (const r of rows) {
      if (seen.has(r.video_id)) continue;
      seen.add(r.video_id);
      out.push(toArtifact(r));
      if (out.length >= limit) break;
    }
    return out;
  }
}
