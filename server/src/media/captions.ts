import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CaptionSegment, CaptionWord } from '../../../renderers/remotion/types.ts';
import { bins, run } from './proc.ts';

export interface SceneSpan {
  n: number;
  startSec: number;
  speechSec: number; // length of the spoken part (TTS duration)
  text: string;
}

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/transcribe.py');

/** Local Whisper (faster-whisper) word timestamps. */
export async function whisperWords(audio: string, model: string, language: string, signal?: AbortSignal): Promise<CaptionWord[]> {
  const out = await run(bins.python(), [SCRIPT, audio, model, language.split('-')[0]], { signal, timeoutMs: 20 * 60 * 1000 });
  const j = JSON.parse(out.trim().split('\n').pop()!);
  return j.words as CaptionWord[];
}

/** Fallback: spread each scene's script words over its spoken span, weighted by word length. */
export function estimateWords(spans: SceneSpan[]): CaptionWord[] {
  const words: CaptionWord[] = [];
  for (const s of spans) {
    const tokens = s.text.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || s.speechSec <= 0) continue;
    const weights = tokens.map((t) => t.length + 2);
    const total = weights.reduce((a, b) => a + b, 0);
    let t = s.startSec;
    tokens.forEach((tok, i) => {
      const d = (weights[i] / total) * s.speechSec;
      words.push({ text: tok, start: +t.toFixed(3), end: +(t + d).toFixed(3) });
      t += d;
    });
  }
  return words;
}

/** Group words into short on-screen chunks: ≤ maxWords, ≤ maxChars, break on pauses and sentence ends. */
export function groupWords(words: CaptionWord[], opts: { maxWords?: number; maxChars?: number; pauseSec?: number } = {}): CaptionSegment[] {
  const maxWords = opts.maxWords ?? 3;
  const maxChars = opts.maxChars ?? 18;
  const pause = opts.pauseSec ?? 0.45;
  const segs: CaptionSegment[] = [];
  let cur: CaptionWord[] = [];
  const flush = () => {
    if (cur.length) segs.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of words) {
    const chars = cur.map((c) => c.text).join(' ').length + w.text.length + 1;
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length && (cur.length >= maxWords || chars > maxChars || gap > pause)) flush();
    cur.push(w);
    if (/[.!?…।]$/.test(w.text)) flush();
  }
  flush();
  // Hold each caption until the next one starts (or ≤ 0.6s) so it doesn't flicker off between words.
  return segs.map((s, i) => ({ ...s, end: Math.min(segs[i + 1]?.start ?? s.end + 0.6, s.end + 0.6) }));
}

const ts = (sec: number) => {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};

export function toSrt(segments: CaptionSegment[]): string {
  return segments.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${s.words.map((w) => w.text).join(' ')}\n`).join('\n');
}
