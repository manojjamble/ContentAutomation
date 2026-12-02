// Ordered, append-only migrations. Applied via PRAGMA user_version.
// Never edit a shipped migration; add a new one.
export const migrations: string[] = [
  // 001 — initial schema (full data model from the spec; later milestones fill these tables)
  `
  CREATE TABLE channels (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    slug               TEXT NOT NULL UNIQUE,
    name               TEXT NOT NULL,
    niche              TEXT NOT NULL DEFAULT '',
    language           TEXT NOT NULL DEFAULT 'en',
    platforms          TEXT NOT NULL DEFAULT '[]',   -- JSON array of Platform
    brand_voice        TEXT NOT NULL DEFAULT '',     -- markdown
    visual_style       TEXT NOT NULL DEFAULT '',     -- markdown
    default_video_type TEXT NOT NULL DEFAULT 'image-voice',
    posting_schedule   TEXT NOT NULL DEFAULT '',
    created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE videos (
    id            TEXT PRIMARY KEY,
    channel_id    INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    title         TEXT NOT NULL DEFAULT '',
    topic         TEXT NOT NULL DEFAULT '',
    video_type    TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'IDEA',
    current_phase TEXT,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    scheduled_at  TEXT
  );
  CREATE INDEX idx_videos_channel ON videos(channel_id);

  CREATE TABLE jobs (
    id            TEXT PRIMARY KEY,
    video_id      TEXT REFERENCES videos(id) ON DELETE CASCADE,
    channel_id    INTEGER REFERENCES channels(id) ON DELETE CASCADE,
    phase         TEXT NOT NULL,
    agent         TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'queued',
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    started_at    TEXT,
    finished_at   TEXT,
    log_path      TEXT,
    error         TEXT,
    duration_ms   INTEGER,
    cost_estimate REAL
  );
  CREATE INDEX idx_jobs_video ON jobs(video_id);
  CREATE INDEX idx_jobs_status ON jobs(status);

  CREATE TABLE artifacts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id   TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    path       TEXT NOT NULL,
    version    INTEGER NOT NULL DEFAULT 1,
    approved   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (video_id, kind, version)
  );

  CREATE TABLE events (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id  TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    ts      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    type    TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX idx_events_job ON events(job_id, id);
  `,
  // 002 — job input/result payloads (for retry + display) and runtime settings
  `
  ALTER TABLE jobs ADD COLUMN input TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE jobs ADD COLUMN result TEXT;
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 003 — video format + topic brief; artifact metadata and review state
  `
  ALTER TABLE videos ADD COLUMN format TEXT NOT NULL DEFAULT 'short';
  ALTER TABLE videos ADD COLUMN topic_brief TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE artifacts ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE artifacts ADD COLUMN rejected INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE artifacts ADD COLUMN notes TEXT;
  `,
  // 004 — per-channel TTS voice ('' = default for the channel language)
  `
  ALTER TABLE channels ADD COLUMN tts_voice TEXT NOT NULL DEFAULT '';
  `,
  // 005 — publishing record
  `
  ALTER TABLE videos ADD COLUMN published_at TEXT;
  ALTER TABLE videos ADD COLUMN published_urls TEXT NOT NULL DEFAULT '{}';
  `,
];
