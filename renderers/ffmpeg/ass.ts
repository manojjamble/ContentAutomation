import type { CaptionSegment } from '../remotion/types.ts';

/** "#rrggbb" → ASS "&H00BBGGRR". */
export const assColor = (hex: string) => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();

const time = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/[{}]/g, '').replace(/\n/g, ' ');

/**
 * Burned-in captions as ASS (libass via ffmpeg `subtitles`): same look as the Remotion captions —
 * bold uppercase, thick outline, the word being spoken in the accent colour.
 */
export function toAss(segments: CaptionSegment[], o: { width: number; height: number; accent: string; font?: string; uppercase?: boolean }): string {
  const vertical = o.height > o.width;
  const size = Math.round((vertical ? o.width : o.height) * (vertical ? 0.09 : 0.07));
  const marginV = Math.round(o.height * (vertical ? 0.2 : 0.08));
  const accent = assColor(o.accent);
  const font = o.font ?? 'DejaVu Sans';
  const lines: string[] = [];
  for (const seg of segments) {
    const words = seg.words.map((w) => esc(o.uppercase === false ? w.text : w.text.toUpperCase()));
    seg.words.forEach((w, i) => {
      const start = i === 0 ? seg.start : w.start;
      const end = i === seg.words.length - 1 ? seg.end : seg.words[i + 1].start;
      if (end <= start) return;
      const text = words.map((t, j) => (j === i ? `{\\c${accent}}${t}{\\c&H00FFFFFF}` : t)).join(' ');
      lines.push(`Dialogue: 0,${time(start)},${time(end)},Cap,,0,0,0,,${text}`);
    });
  }
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${o.width}
PlayResY: ${o.height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(3, Math.round(size / 12))},${Math.round(size / 30)},2,${Math.round(o.width * 0.07)},${Math.round(o.width * 0.07)},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join('\n')}
`;
}
