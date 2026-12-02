import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_STACK, type CaptionSegment, type Theme } from './types.ts';

/** Burned-in, word-highlighted captions (TikTok/Shorts style). */
export const Captions: React.FC<{ segments: CaptionSegment[]; theme: Theme }> = ({ segments, theme }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const seg = segments.find((s) => t >= s.start && t < s.end);
  if (!seg) return null;
  const vertical = height > width;
  const size = Math.round((vertical ? width : height) * (vertical ? 0.075 : 0.06));
  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: height * (vertical ? 0.2 : 0.08) }}>
      <div
        style={{
          maxWidth: width * 0.86,
          textAlign: 'center',
          fontFamily: FONT_STACK.sans,
          fontWeight: 900,
          fontSize: size,
          lineHeight: 1.15,
          textTransform: 'uppercase',
          WebkitTextStroke: `${Math.max(2, size / 14)}px #000`,
          paintOrder: 'stroke fill',
          textShadow: '0 6px 18px rgba(0,0,0,0.55)',
        }}
      >
        {seg.words.map((w, i) => {
          const active = t >= w.start && t < w.end;
          return (
            <span key={i} style={{ color: active ? theme.accent : '#ffffff', display: 'inline-block', margin: `0 ${size * 0.12}px`, transform: active ? 'scale(1.08)' : 'none' }}>
              {w.text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
