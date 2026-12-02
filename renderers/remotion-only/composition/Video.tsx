import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { Captions } from '../../remotion/Captions.tsx';
import type { RemotionOnlyProps } from '../../remotion/types.ts';
import { Scene } from './Scenes.tsx';

/** remotion-only: one animated scene per script scene, timed to the voiceover, with burned-in captions. */
export const RemotionOnlyVideo: React.FC<RemotionOnlyProps> = ({ fps, theme, scenes, captions }) => (
  <AbsoluteFill style={{ background: theme.background }}>
    {scenes.map((s) => (
      <Sequence key={s.n} from={Math.round(s.startSec * fps)} durationInFrames={Math.max(1, Math.round(s.durationSec * fps))}>
        <Scene spec={s.spec} theme={theme} />
      </Sequence>
    ))}
    <Captions segments={captions} theme={theme} />
  </AbsoluteFill>
);
