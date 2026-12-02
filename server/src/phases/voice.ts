import fs from 'node:fs';
import path from 'node:path';
import type { Script, Settings } from '../../../shared/types.ts';
import type { CaptionWord } from '../../../renderers/remotion/types.ts';
import type { TimelineSlot } from '../../../renderers/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { estimateWords, groupWords, toSrt, whisperWords } from '../media/captions.ts';
import { buildVoiceTrack } from '../media/ffmpeg.ts';
import { TTS_PROVIDERS, voiceFor, type TtsProvider } from '../media/tts.ts';
import { statusAfterPhase } from '../pipeline/stateMachine.ts';
import { getRenderer } from '../../../renderers/index.ts';
import { clipAudio } from '../../../renderers/ffmpeg/clips.ts';
import { findReady } from '../../../renderers/ffmpeg/common.ts';
import { sceneId } from '../../../renderers/types.ts';
import { probeVideo } from '../media/ffmpeg.ts';
import { bins, run } from '../media/proc.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { readJson } from './script.ts';

const LEAD_OUT_SEC = 0.4; // breathing room after each scene's line
const MIN_SCENE_SEC = 1.5;

/**
 * Scene slots. Speech-timed: each scene lasts its voiceover + lead-out (silent scenes keep their planned length).
 * Clip-timed: each scene lasts its supplied clip, extended if the voiceover for it is longer.
 */
export function buildTimeline(script: Script, speech: Map<number, number>, clips?: Map<number, number>): TimelineSlot[] {
  let t = 0;
  return script.scenes.map((sc) => {
    const speechSec = speech.get(sc.n) ?? 0;
    const clip = clips?.get(sc.n);
    const durationSec = +(
      clip !== undefined
        ? speechSec > clip + 0.01
          ? speechSec + 0.2 // narration runs past the clip: hold the last frame a little longer
          : clip
        : speechSec > 0
          ? Math.max(speechSec + LEAD_OUT_SEC, MIN_SCENE_SEC)
          : Math.max(sc.duration_sec, MIN_SCENE_SEC)
    ).toFixed(3);
    const slot = { n: sc.n, startSec: +t.toFixed(3), durationSec, speechSec: +speechSec.toFixed(3) };
    t += durationSec;
    return slot;
  });
}

interface Deps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  videoDir: (slug: string, videoId: string) => string;
  settings: () => Settings;
  tts?: (name: Settings['ttsProvider']) => TtsProvider; // test override
}

export function voiceHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'voice',
    agent: 'tts',
    usesRunner: false,
    async execute({ job, emit, signal }) {
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const scriptArt = deps.artifacts.approved(video.id, 'script');
      if (!scriptArt) throw new Error('No approved script');
      const script = readJson<Script>(scriptArt.path);
      const s = deps.settings();
      const provider = deps.tts?.(s.ttsProvider) ?? TTS_PROVIDERS[s.ttsProvider]();
      const voice = voiceFor(ch.language, ch.tts_voice);

      const version = deps.artifacts.nextVersion(video.id, 'voiceover');
      const voiceDir = path.join(deps.videoDir(ch.slug, video.id), 'voice');
      const partsDir = path.join(voiceDir, `v${version}`);
      fs.mkdirSync(partsDir, { recursive: true });
      if ((getRenderer(video.video_type).audio?.speech ?? 'tts') === 'tts') emit({ type: 'log', level: 'info', message: `TTS: ${provider.name} · voice ${voice} · rate ${s.ttsRate}` });

      const audioPlan = getRenderer(video.video_type).audio ?? { speech: 'tts', timing: 'speech' };
      const speech = new Map<number, number>();
      const files = new Map<number, string>();
      const clips = new Map<number, number>();
      const readyDir = path.join(deps.videoDir(ch.slug, video.id), 'assets', 'ready');
      const ff = (args: string[]) => run(bins.ffmpeg(), args, { signal });

      if (audioPlan.timing === 'clips' || audioPlan.speech === 'clips') {
        for (const sc of script.scenes) {
          const file = findReady(readyDir, sceneId(sc.n));
          if (!file) throw new Error(`Missing clip ${sceneId(sc.n)} in assets/ready`);
          const info = await probeVideo(file);
          clips.set(sc.n, info.duration);
          if (audioPlan.speech === 'clips') {
            if (!info.hasAudio) emit({ type: 'log', level: 'warn', message: `${sceneId(sc.n)} has no audio track — that line will be silent` });
            const out = path.join(partsDir, `${sceneId(sc.n)}.wav`);
            await clipAudio(ff, { file, out, duration: info.duration, hasAudio: info.hasAudio });
            speech.set(sc.n, info.duration);
            files.set(sc.n, out);
            emit({ type: 'log', level: 'info', message: `Scene ${sc.n}: clip ${info.duration.toFixed(1)}s${info.hasAudio ? ' with dialogue audio' : ''}` });
          }
        }
      }

      for (const sc of audioPlan.speech === 'tts' ? script.scenes : []) {
        if (!sc.voiceover.trim()) continue;
        const text = sc.voiceover.replace(/^[A-Z][A-Z ]{1,20}:\s*/, ''); // drop "NANI: " speaker tags
        const out = await provider.synthesize({ text, voice, rate: s.ttsRate, outFile: path.join(partsDir, `scene-${String(sc.n).padStart(2, '0')}`), signal });
        speech.set(sc.n, out.durationSec);
        files.set(sc.n, out.file);
        emit({ type: 'log', level: 'info', message: `Scene ${sc.n}: ${out.durationSec.toFixed(1)}s` });
      }

      const timeline = buildTimeline(script, speech, audioPlan.timing === 'clips' ? clips : undefined);
      const voiceFile = path.join(voiceDir, `voice.v${version}.wav`);
      await buildVoiceTrack(timeline.map((t) => ({ file: files.get(t.n) ?? null, durationSec: t.durationSec })), voiceFile, signal);
      const totalSec = timeline.reduce((a, t) => a + t.durationSec, 0);
      emit({ type: 'log', level: 'info', message: `Voice track: ${totalSec.toFixed(1)}s (script planned ${script.duration_sec}s)` });

      // Captions: local Whisper for real word timings; estimate from the script if unavailable.
      const spans = timeline.map((t) => ({ n: t.n, startSec: t.startSec, speechSec: t.speechSec, text: script.scenes.find((x) => x.n === t.n)!.voiceover.replace(/^[A-Z][A-Z ]{1,20}:\s*/, '') }));
      let words: CaptionWord[] = [];
      let captionProvider: string = s.captionProvider;
      if (s.captionProvider !== 'estimate') {
        try {
          emit({ type: 'log', level: 'info', message: `Transcribing with faster-whisper (${s.whisperModel})…` });
          words = await whisperWords(voiceFile, s.whisperModel, ch.language, signal);
          captionProvider = 'whisper';
          if (!words.length) throw new Error('Whisper returned no words');
        } catch (err) {
          if (signal.aborted) throw err;
          if (s.captionProvider === 'whisper') throw err;
          emit({ type: 'log', level: 'warn', message: `Whisper unavailable (${(err as Error).message.slice(0, 200)}) — estimating caption timing from the script` });
          words = [];
        }
      }
      if (!words.length) {
        words = estimateWords(spans);
        captionProvider = 'estimate';
      }
      const segments = groupWords(words, video.format === 'short' ? { maxWords: 3, maxChars: 18 } : { maxWords: 7, maxChars: 42 });
      const captionsFile = path.join(voiceDir, `captions.v${version}.json`);
      fs.writeFileSync(captionsFile, JSON.stringify({ provider: captionProvider, words, segments }, null, 2));
      fs.writeFileSync(path.join(voiceDir, `captions.v${version}.srt`), toSrt(segments));

      const voiceArt = deps.artifacts.add({
        videoId: video.id,
        kind: 'voiceover',
        path: voiceFile,
        version,
        meta: {
          timeline,
          totalSec: +totalSec.toFixed(3),
          provider: audioPlan.speech === 'clips' ? 'clip audio' : provider.name,
          voice: audioPlan.speech === 'clips' ? '—' : voice,
          scriptArtifactId: scriptArt.id,
        },
      });
      deps.artifacts.add({
        videoId: video.id,
        kind: 'captions',
        path: captionsFile,
        version: deps.artifacts.nextVersion(video.id, 'captions'),
        meta: { provider: captionProvider, segments: segments.length, voiceArtifactId: voiceArt.id },
      });
      deps.videos.update(video.id, { status: statusAfterPhase('voice') });
      emit({ type: 'log', level: 'info', message: `Captions: ${segments.length} segments (${captionProvider})` });
      return { result: { voiceArtifactId: voiceArt.id, totalSec } };
    },
  };
}
