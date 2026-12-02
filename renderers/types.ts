import type { Channel, RequiredAsset, Script, Video, VideoFormat, VideoType } from '../shared/types.ts';
import type { Ff } from './ffmpeg/types.ts';
import type { OutputFile } from './ffmpeg/outputs.ts';
import type { CaptionSegment } from './remotion/types.ts';

export interface PlanContext {
  script: Script;
  format: VideoFormat;
}

/**
 * A video-type renderer. `plan` decides which human-supplied assets the video needs (M4);
 * `assemble` turns ready assets + voiceover into the final render (added from M5).
 */
export interface TimelineSlot {
  n: number; // script scene number
  startSec: number;
  durationSec: number;
  speechSec: number;
}

/** Everything a renderer needs to assemble; side effects are injected so renderers stay free of server internals. */
export interface AssembleContext {
  video: Video;
  channel: Channel;
  script: Script;
  timeline: TimelineSlot[];
  captions: CaptionSegment[];
  voiceFile: string;
  readyDir: string; // human-supplied assets (assets/ready)
  renderDir: string; // write outputs here
  channelDir: string; // per-channel persistent files (e.g. theme)
  version: number; // render version → name outputs *.v{version}.*
  signal: AbortSignal;
  log: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** Run this renderer's assembler agent with a prompt; resolves with its final text. */
  runAgent: (prompt: string) => Promise<string>;
  renderComposition: (compositionId: string, props: Record<string, unknown>, out: string) => Promise<void>;
  /** Run ffmpeg (cancellable with the job). */
  ff: Ff;
  probe: (file: string) => Promise<{ width: number; height: number; duration: number; hasAudio: boolean }>;
  /** Background music for this video (picked from the channel's music folder), or null. */
  musicFile: string | null;
  options: { musicVolumeDb: number; exportBothAspects: boolean };
}

export interface AssembleResult {
  videoFile: string; // primary output (native aspect)
  outputs: OutputFile[]; // every exported file, primary first
  meta: Record<string, unknown>;
}

export interface AudioPlan {
  /** Where the spoken track comes from: TTS of the script, or the supplied clips' own audio (Veo dialogue). */
  speech: 'tts' | 'clips';
  /** What sets each scene's length: the speech, or the supplied clip (speech longer than a clip extends it). */
  timing: 'speech' | 'clips';
}

export interface Renderer {
  type: VideoType;
  label: string;
  audio?: AudioPlan; // default { speech: 'tts', timing: 'speech' }
  plan(ctx: PlanContext): RequiredAsset[];
  /** Agent used during assembly (e.g. remotion-composer); omitted = no agent. */
  assemblerAgent?: string;
  /** Not every type can assemble yet (later milestones). */
  assemble?(ctx: AssembleContext): Promise<AssembleResult>;
}

export const dimensionsFor = (format: VideoFormat) => (format === 'short' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 });

export const aspectFor = (format: VideoFormat) => (format === 'short' ? '9:16' : '16:9') as RequiredAsset['aspect'];
export const sceneId = (n: number) => `scene-${String(n).padStart(2, '0')}`;
export const VIDEO_EXT = ['mp4', 'mov', 'webm'];
export const IMAGE_EXT = ['png', 'jpg', 'webp'];

/** One asset per script scene — the common case. */
export function perScene(ctx: PlanContext, kind: RequiredAsset['kind'], source: RequiredAsset['source'], maxClipSec?: number): RequiredAsset[] {
  return ctx.script.scenes.map((sc) => ({
    id: sceneId(sc.n),
    scene: sc.n,
    kind,
    source,
    duration_sec: maxClipSec ? Math.min(sc.duration_sec, maxClipSec) : sc.duration_sec,
    aspect: aspectFor(ctx.format),
    extensions: kind === 'video' ? VIDEO_EXT : IMAGE_EXT,
    description: sc.visual,
  }));
}
