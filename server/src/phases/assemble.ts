import fs from 'node:fs';
import path from 'node:path';
import type { Script } from '../../../shared/types.ts';
import { getRenderer } from '../../../renderers/index.ts';
import type { CaptionSegment } from '../../../renderers/remotion/types.ts';
import type { AssembleContext, TimelineSlot } from '../../../renderers/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { muxVoice, probeVideo } from '../media/ffmpeg.ts';
import type { CompositionRenderer } from '../media/remotion.ts';
import { statusAfterPhase } from '../pipeline/stateMachine.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { runJobAgent, type PhaseDeps } from './common.ts';
import { readJson } from './script.ts';

interface Deps extends PhaseDeps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  videoDir: (slug: string, videoId: string) => string;
  channelDir: (slug: string) => string;
  compositions: CompositionRenderer;
}

export function assembleHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'assemble',
    agent: 'remotion-composer', // per video type: the service enqueues renderer.assemblerAgent
    async execute(ctx) {
      const { job, emit, signal } = ctx;
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const renderer = getRenderer(video.video_type);
      if (!renderer.assemble) throw new Error(`Assembly for ${video.video_type} isn't implemented yet`);

      const scriptArt = deps.artifacts.approved(video.id, 'script');
      const voiceArt = deps.artifacts.latest(video.id, 'voiceover');
      const captionsArt = deps.artifacts.list(video.id, 'captions').find((c) => c.meta.voiceArtifactId === voiceArt?.id);
      if (!scriptArt || !voiceArt || !captionsArt) throw new Error('Needs an approved script and a voiceover (run the voice phase first)');

      const dir = deps.videoDir(ch.slug, video.id);
      const renderDir = path.join(dir, 'render');
      fs.mkdirSync(renderDir, { recursive: true });
      const version = deps.artifacts.nextVersion(video.id, 'render');
      let costUsd = 0;
      let lastPct = -10;

      const actx: AssembleContext = {
        video,
        channel: ch,
        script: readJson<Script>(scriptArt.path),
        timeline: voiceArt.meta.timeline as TimelineSlot[],
        captions: readJson<{ segments: CaptionSegment[] }>(captionsArt.path).segments,
        voiceFile: voiceArt.path,
        readyDir: path.join(dir, 'assets', 'ready'),
        renderDir,
        channelDir: deps.channelDir(ch.slug),
        version,
        signal,
        log: (level, message) => emit({ type: 'log', level, message }),
        runAgent: async (prompt) => {
          const res = await runJobAgent(ctx, deps, prompt, renderDir);
          costUsd += res.costUsd ?? 0;
          return res.text;
        },
        renderComposition: (compositionId, props, out) =>
          deps.compositions.render({
            compositionId,
            props,
            out,
            signal,
            onProgress: (p) => {
              const pct = Math.floor(p * 100);
              if (pct >= lastPct + 10) {
                lastPct = pct - (pct % 10);
                emit({ type: 'log', level: 'info', message: `Rendering… ${lastPct}%` });
              }
            },
          }),
        muxVoice: async (v, a, out) => {
          await muxVoice(v, a, out, signal);
        },
      };

      const result = await renderer.assemble(actx);
      const info = await probeVideo(result.videoFile);
      const artifact = deps.artifacts.add({
        videoId: video.id,
        kind: 'render',
        path: result.videoFile,
        version,
        meta: { ...result.meta, duration: +info.duration.toFixed(2), width: info.width, height: info.height, hasAudio: info.hasAudio, bytes: fs.statSync(result.videoFile).size, voiceArtifactId: voiceArt.id, captionsArtifactId: captionsArt.id },
      });
      deps.videos.update(video.id, { status: statusAfterPhase('assemble') });
      emit({ type: 'log', level: 'info', message: `Rendered ${path.basename(result.videoFile)} · ${info.width}×${info.height} · ${info.duration.toFixed(1)}s` });
      return { result: { artifactId: artifact.id, file: result.videoFile }, costUsd };
    },
  };
}
