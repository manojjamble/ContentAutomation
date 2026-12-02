import fs from 'node:fs';
import path from 'node:path';
import type { Script } from '../../../shared/types.ts';
import { getRenderer } from '../../../renderers/index.ts';
import type { CaptionSegment } from '../../../renderers/remotion/types.ts';
import type { AssembleContext, TimelineSlot } from '../../../renderers/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { probeVideo } from '../media/ffmpeg.ts';
import { pickMusic } from '../media/music.ts';
import { bins, run } from '../media/proc.ts';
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
    agent: 'remotion-composer', // per video type: the service enqueues renderer.assemblerAgent ?? 'ffmpeg-assembler'
    usesRunner: (job) => job.agent !== 'ffmpeg-assembler',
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
      const settings = deps.settings();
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
        ff: (args, cwd) => run(bins.ffmpeg(), args, { signal, cwd }),
        probe: probeVideo,
        musicFile: pickMusic(deps.channelDir(ch.slug), video.id),
        options: { musicVolumeDb: settings.musicVolumeDb, exportBothAspects: settings.exportBothAspects },
      };

      const result = await renderer.assemble(actx);
      const info = await probeVideo(result.videoFile);
      const artifact = deps.artifacts.add({
        videoId: video.id,
        kind: 'render',
        path: result.videoFile,
        version,
        meta: {
          ...result.meta,
          outputs: result.outputs.map((x) => ({ aspect: x.aspect, file: path.basename(x.file), width: x.width, height: x.height })),
          duration: +info.duration.toFixed(2), width: info.width, height: info.height, hasAudio: info.hasAudio, bytes: fs.statSync(result.videoFile).size, voiceArtifactId: voiceArt.id, captionsArtifactId: captionsArt.id },
      });
      deps.videos.update(video.id, { status: statusAfterPhase('assemble') });
      emit({ type: 'log', level: 'info', message: `Rendered ${result.outputs.map((x) => path.basename(x.file)).join(' + ')} · ${info.duration.toFixed(1)}s` });
      return { result: { artifactId: artifact.id, file: result.videoFile }, costUsd };
    },
  };
}
