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
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { readJson } from './script.ts';

const LEAD_OUT_SEC = 0.4; // breathing room after each scene's line
const MIN_SCENE_SEC = 1.5;

/** Scene slots: each scene lasts as long as its voiceover (+ lead-out); silent scenes keep their planned length. */
export function buildTimeline(script: Script, speech: Map<number, number>): TimelineSlot[] {
  let t = 0;
  return script.scenes.map((sc) => {
    const speechSec = speech.get(sc.n) ?? 0;
    const durationSec = +(speechSec > 0 ? Math.max(speechSec + LEAD_OUT_SEC, MIN_SCENE_SEC) : Math.max(sc.duration_sec, MIN_SCENE_SEC)).toFixed(3);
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
      emit({ type: 'log', level: 'info', message: `TTS: ${provider.name} · voice ${voice} · rate ${s.ttsRate}` });

      const speech = new Map<number, number>();
      const files = new Map<number, string>();
      for (const sc of script.scenes) {
        if (!sc.voiceover.trim()) continue;
        const text = sc.voiceover.replace(/^[A-Z][A-Z ]{1,20}:\s*/, ''); // drop "NANI: " speaker tags
        const out = await provider.synthesize({ text, voice, rate: s.ttsRate, outFile: path.join(partsDir, `scene-${String(sc.n).padStart(2, '0')}`), signal });
        speech.set(sc.n, out.durationSec);
        files.set(sc.n, out.file);
        emit({ type: 'log', level: 'info', message: `Scene ${sc.n}: ${out.durationSec.toFixed(1)}s` });
      }

      const timeline = buildTimeline(script, speech);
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
        meta: { timeline, totalSec: +totalSec.toFixed(3), provider: provider.name, voice, scriptArtifactId: scriptArt.id },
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
