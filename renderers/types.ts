import type { RequiredAsset, Script, VideoFormat, VideoType } from '../shared/types.ts';

export interface PlanContext {
  script: Script;
  format: VideoFormat;
}

/**
 * A video-type renderer. `plan` decides which human-supplied assets the video needs (M4);
 * `assemble` turns ready assets + voiceover into the final render (added from M5).
 */
export interface Renderer {
  type: VideoType;
  label: string;
  plan(ctx: PlanContext): RequiredAsset[];
}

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
