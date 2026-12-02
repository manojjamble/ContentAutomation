// Types shared between the Fastify server and the React dashboard.
// Keep this file dependency-free so both sides can import it.

export const PLATFORMS = ['youtube', 'instagram', 'facebook'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const VIDEO_TYPES = ['cinematic', 'character-speaking', 'image-voice', 'remotion-only'] as const;
export type VideoType = (typeof VIDEO_TYPES)[number];

export const VIDEO_STATUSES = [
  'IDEA',
  'RESEARCHED',
  'SCRIPTED',
  'SCRIPT_APPROVED',
  'ASSET_PROMPTS_READY',
  'WAITING_ASSETS',
  'ASSETS_READY',
  'VOICED',
  'ASSEMBLED',
  'QA_PASSED',
  'PUBLISH_READY',
  'PUBLISHED',
] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const JOB_STATUSES = ['queued', 'running', 'waiting_human', 'succeeded', 'failed', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface Channel {
  id: number;
  slug: string;
  name: string;
  niche: string;
  language: string;
  platforms: Platform[];
  brand_voice: string;
  visual_style: string;
  default_video_type: VideoType;
  posting_schedule: string;
  created_at: string;
}

export type ChannelInput = Omit<Channel, 'id' | 'created_at'>;

export interface ChannelSummary extends Channel {
  video_count: number;
  last_video_title: string | null;
  next_scheduled_at: string | null;
  jobs_running: number;
  waiting_on_me: number;
}

export interface Video {
  id: string;
  channel_id: number;
  title: string;
  topic: string;
  video_type: VideoType;
  status: VideoStatus;
  current_phase: string | null;
  created_at: string;
  scheduled_at: string | null;
}

export interface Job {
  id: string;
  video_id: string | null;
  channel_id: number | null;
  phase: string;
  agent: string;
  status: JobStatus;
  input: unknown;
  result: unknown;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  log_path: string | null;
  error: string | null;
  duration_ms: number | null;
  cost_estimate: number | null;
}

/** Normalized agent event as stored in `events.payload` (mirrors server RunnerEvent). */
export type JobEventPayload =
  | { type: 'init'; model?: string; tools?: string[]; cwd?: string; sessionId?: string }
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id?: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId?: string; isError: boolean; preview: string }
  | { type: 'result'; subtype: string; isError: boolean; result?: string; errors?: string[]; costUsd?: number; durationMs?: number; numTurns?: number }
  | { type: 'stderr'; text: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };

export interface JobEvent {
  id: number;
  job_id: string;
  ts: string;
  type: string;
  payload: JobEventPayload | unknown;
}

export interface Topic {
  rank: number;
  title: string;
  hook: string;
  angle: string;
  evidence: string;
}

export interface TopicResearchResult {
  topics: Topic[];
  topicsPath: string;
  droppedDuplicates: string[];
}

export const RUNNER_KINDS = ['cli', 'sdk', 'mock'] as const;
export type RunnerKind = (typeof RUNNER_KINDS)[number];

export interface Settings {
  agentConcurrency: number;
  runner: RunnerKind;
  model: string; // '' = agent/CLI default
  maxTurns: number; // 0 = no limit flag
}

export interface ApiError {
  error: string;
  details?: unknown;
}
