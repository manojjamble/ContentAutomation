// Props shared by the Remotion compositions. Plain data only (no React) so the server can build them.

export interface Theme {
  background: string; // hex
  foreground: string;
  accent: string;
  muted: string;
  font: 'sans' | 'serif' | 'mono';
}

export type SceneSpec =
  | { type: 'kinetic'; lines: string[]; emphasis?: string }
  | { type: 'bullets'; title: string; items: string[] }
  | { type: 'big_number'; value: string; label: string }
  | { type: 'bar_chart'; title: string; unit?: string; bars: { label: string; value: number }[] }
  | { type: 'code'; language: string; code: string }
  | { type: 'quote'; text: string; attribution?: string }
  | { type: 'flow'; title?: string; steps: string[] }
  | { type: 'comparison'; left: { title: string; points: string[] }; right: { title: string; points: string[] } };

export interface CaptionWord {
  text: string;
  start: number; // seconds
  end: number;
}

export interface CaptionSegment {
  start: number;
  end: number;
  words: CaptionWord[];
}

export interface TimedScene {
  n: number;
  startSec: number;
  durationSec: number;
  spec: SceneSpec;
}

export interface RemotionOnlyProps extends Record<string, unknown> {
  fps: number;
  width: number;
  height: number;
  title: string;
  theme: Theme;
  scenes: TimedScene[];
  captions: CaptionSegment[];
}

export const FONT_STACK: Record<Theme['font'], string> = {
  // System fonts only: renders must work offline (no Google Fonts download at render time).
  sans: '"Inter", "Helvetica Neue", Arial, "Noto Sans", "Noto Sans Devanagari", sans-serif',
  serif: 'Georgia, "Times New Roman", "Noto Serif", "Noto Serif Devanagari", serif',
  mono: '"JetBrains Mono", "Fira Code", Menlo, Consolas, "DejaVu Sans Mono", monospace',
};

export const totalSeconds = (scenes: TimedScene[]) =>
  scenes.reduce((max, s) => Math.max(max, s.startSec + s.durationSec), 0);
