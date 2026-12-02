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

export interface ApiError {
  error: string;
  details?: unknown;
}
