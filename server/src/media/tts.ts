import fs from 'node:fs';
import path from 'node:path';
import { probeDuration, silence } from './ffmpeg.ts';
import { bins, run } from './proc.ts';

export interface TtsRequest {
  text: string;
  voice: string;
  rate: string; // e.g. "+0%", "+10%"
  outFile: string; // without extension; provider decides
  signal?: AbortSignal;
}

export interface TtsProvider {
  readonly name: string;
  /** Returns the written file path and its duration in seconds. */
  synthesize(req: TtsRequest): Promise<{ file: string; durationSec: number }>;
}

/** Default voice per channel language (edge-tts voice names). Override per channel. */
export const DEFAULT_VOICES: Record<string, string> = {
  en: 'en-US-AndrewNeural',
  hi: 'hi-IN-SwaraNeural',
  es: 'es-ES-AlvaroNeural',
  fr: 'fr-FR-HenriNeural',
  de: 'de-DE-ConradNeural',
  pt: 'pt-BR-AntonioNeural',
};
export const voiceFor = (language: string, override?: string) =>
  override || DEFAULT_VOICES[language.split('-')[0]] || 'en-US-EmmaMultilingualNeural';

/** Microsoft Edge online voices via the `edge-tts` CLI (pip install edge-tts). Flags per `edge-tts --help` 7.x. */
export class EdgeTts implements TtsProvider {
  readonly name = 'edge';
  async synthesize(req: TtsRequest) {
    const file = `${req.outFile}.mp3`;
    const textFile = `${req.outFile}.txt`;
    fs.writeFileSync(textFile, req.text);
    await run(bins.edgeTts(), ['-f', textFile, '-v', req.voice, `--rate=${req.rate}`, '--write-media', file, '--no-progress'], { signal: req.signal, timeoutMs: 120000 });
    return { file, durationSec: await probeDuration(file, req.signal) };
  }
}

/** Offline placeholder: silence sized like speech (~2.6 words/s). For tests and trying the pipeline without network. */
export class SilentTts implements TtsProvider {
  readonly name = 'silent';
  async synthesize(req: TtsRequest) {
    const file = `${req.outFile}.wav`;
    const words = req.text.trim().split(/\s+/).filter(Boolean).length;
    await silence(file, Math.max(0.8, words / 2.6), req.signal);
    return { file, durationSec: await probeDuration(file, req.signal) };
  }
}

export const TTS_PROVIDERS: Record<string, () => TtsProvider> = { edge: () => new EdgeTts(), silent: () => new SilentTts() };

export const ensureDir = (f: string) => fs.mkdirSync(path.dirname(f), { recursive: true });
