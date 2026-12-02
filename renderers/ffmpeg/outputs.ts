import fs from 'node:fs';
import path from 'node:path';
import type { CaptionSegment } from '../remotion/types.ts';
import { toAss } from './ass.ts';
import { DIMS, X264, aspectSuffix, otherAspect, type Aspect, type Ff } from './types.ts';

export interface OutputFile {
  aspect: Aspect;
  file: string;
  width: number;
  height: number;
}

/** Fit a frame into another aspect: blurred, darkened cover fill behind the whole picture. */
export function blurPad(width: number, height: number): string {
  return `split[a][b];[a]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=40,eq=brightness=-0.12[bg];[b]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`;
}

/**
 * Final files: the master (no captions) is encoded in its native aspect and, optionally, the other aspect
 * (blur-padded). Captions are generated per output resolution and burned in; the mixed audio is muxed.
 */
export async function encodeOutputs(
  ff: Ff,
  o: { master: string; audio: string; native: Aspect; both: boolean; captions: CaptionSegment[]; accent: string; renderDir: string; version: number; workDir: string },
): Promise<OutputFile[]> {
  const targets: Aspect[] = o.both ? [o.native, otherAspect(o.native)] : [o.native];
  const outputs: OutputFile[] = [];
  for (const aspect of targets) {
    const { width, height } = DIMS[aspect];
    const assName = `captions.${aspectSuffix(aspect)}.ass`;
    fs.writeFileSync(path.join(o.workDir, assName), toAss(o.captions, { width, height, accent: o.accent }));
    const base = aspect === o.native ? `scale=${width}:${height},setsar=1` : blurPad(width, height);
    const file = path.join(o.renderDir, aspect === o.native ? `video.v${o.version}.mp4` : `video.v${o.version}.${aspectSuffix(aspect)}.mp4`);
    // Run in workDir so the subtitles filter gets a bare file name (no path escaping issues).
    await ff(
      ['-y', '-v', 'error', '-i', o.master, '-i', o.audio, '-filter_complex', `[0:v]${base},subtitles=${assName}[v]`, '-map', '[v]', '-map', '1:a', ...X264, '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', file],
      o.workDir,
    );
    outputs.push({ aspect, file, width, height });
  }
  return outputs;
}
