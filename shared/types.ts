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
  tts_voice: string; // edge-tts voice name; '' = default for the language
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

export const VIDEO_FORMATS = ['short', 'long'] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];

/** The researched topic a video was created from (hook/angle/evidence carried into the script prompt). */
export interface TopicBrief {
  hook?: string;
  angle?: string;
  evidence?: string;
  researchJobId?: string;
  rank?: number;
}

export interface Video {
  id: string;
  channel_id: number;
  title: string;
  topic: string;
  video_type: VideoType;
  format: VideoFormat;
  topic_brief: TopicBrief;
  status: VideoStatus;
  current_phase: string | null;
  created_at: string;
  scheduled_at: string | null;
  published_at: string | null;
  published_urls: Partial<Record<Platform, string>>;
}

export const ARTIFACT_KINDS = [
  'topic_list',
  'script',
  'review',
  'asset_prompts',
  'asset',
  'voiceover',
  'captions',
  'render',
  'qa',
  'metadata',
] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export interface Artifact {
  id: number;
  video_id: string;
  kind: ArtifactKind;
  path: string;
  version: number;
  approved: boolean;
  rejected: boolean;
  notes: string | null;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface ScriptScene {
  n: number;
  duration_sec: number;
  visual: string;
  on_screen_text: string;
  voiceover: string;
}

export interface Script {
  title: string;
  hook: string;
  format: VideoFormat;
  duration_sec: number;
  retention_beats: string[];
  scenes: ScriptScene[];
  cta: string;
}

export interface ReviewIssue {
  type: string;
  quote: string;
  similar_to?: string;
  rewrite: string;
}

export interface OriginalityReview {
  verdict: 'pass' | 'fail';
  score: number;
  summary: string;
  issues: ReviewIssue[];
}

/** What the dashboard can offer for a video right now (computed by the server state machine). */
export interface PhaseAction {
  phase: string;
  label: string;
  kind: 'next' | 'rerun';
  available: boolean; // false = defined but not implemented yet (later milestone)
}

export interface HumanGate {
  status: VideoStatus;
  title: string;
  callToAction: string;
}

export interface VideoDetail extends Video {
  channel_slug: string;
  channel_name: string;
  artifacts: Artifact[];
  jobs: Job[];
  activeJob: Job | null;
  actions: PhaseAction[];
  gate: HumanGate | null;
}

export type AssetMediaKind = 'video' | 'image';
export type AssetSource = 'veo' | 'flow';

/** One file the human must supply, as planned by the video type's renderer. */
export interface RequiredAsset {
  id: string; // canonical file stem, e.g. "scene-01"
  scene: number;
  kind: AssetMediaKind;
  source: AssetSource;
  duration_sec: number;
  aspect: '9:16' | '16:9';
  extensions: string[]; // accepted, lowercase, without dot
  description: string; // from the script scene (visual)
}

export interface AssetPrompt extends RequiredAsset {
  prompt: string;
  negative_prompt?: string;
  notes?: string;
}

export interface StyleSheet {
  look: string;
  palette?: string;
  characters: { name: string; description: string }[];
}

export interface AssetPromptsDoc {
  scriptArtifactId: number;
  scriptVersion: number;
  style_sheet: StyleSheet;
  assets: AssetPrompt[];
}

export interface ReadyAsset {
  id: string;
  file: string; // file name inside assets/ready
  bytes: number;
  artifactId: number;
  warnings: string[];
}

export interface InboxProblem {
  file: string;
  error: string;
}

export interface AssetStatus {
  required: AssetPrompt[]; // from latest asset_prompts artifact ([] if none)
  ready: ReadyAsset[];
  missing: string[];
  inbox: InboxProblem[]; // files still in the inbox and why they weren't accepted
  promptsArtifactId: number | null;
  inboxDir: string; // absolute path — you can also drop files here directly
}

export type QaStatus = 'pass' | 'warn' | 'fail';
export interface QaCheck {
  id: string;
  label: string;
  status: QaStatus;
  detail: string;
}
export interface QaReport {
  verdict: QaStatus; // fail if any check fails, warn if any warns
  checks: QaCheck[];
  renderArtifactId: number;
}

/** Per-platform copy written by metadata-writer. */
export interface PlatformMetadata {
  platform: Platform;
  surface: string; // "YouTube Shorts", "Instagram Reels", "Facebook Reels", "YouTube"
  title: string; // '' where the platform has no title field
  description: string; // description / caption body
  hashtags: string[]; // without '#'
  tags: string[]; // YouTube tags (empty elsewhere)
  file: string; // video file name in the publish folder for this platform
}
export interface PublishPackage {
  dir: string;
  version: number;
  platforms: PlatformMetadata[];
  files: string[];
  thumbnail: string | null;
  captions: string | null;
}

export interface NeedsActionItem {
  video_id: string;
  video_title: string;
  channel_slug: string;
  channel_name: string;
  status: VideoStatus;
  callToAction: string;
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
  ttsProvider: 'edge' | 'silent';
  ttsRate: string; // edge-tts rate, e.g. "+0%", "+10%"
  captionProvider: 'auto' | 'whisper' | 'estimate'; // auto = whisper, falling back to estimate
  whisperModel: string; // faster-whisper model: tiny | base | small | medium | large-v3
  musicVolumeDb: number; // background music level before ducking (e.g. -18)
  exportBothAspects: boolean; // also export the other aspect (9:16 ↔ 16:9)
}

export interface ApiError {
  error: string;
  details?: unknown;
}
