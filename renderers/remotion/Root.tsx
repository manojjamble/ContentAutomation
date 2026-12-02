import React from 'react';
import { Composition } from 'remotion';
import { RemotionOnlyVideo } from '../remotion-only/composition/Video.tsx';
import { totalSeconds, type RemotionOnlyProps } from './types.ts';

const preview: RemotionOnlyProps = {
  fps: 30,
  width: 1080,
  height: 1920,
  title: 'Preview',
  theme: { background: '#0b1020', foreground: '#f8fafc', accent: '#22c55e', muted: '#1e293b', font: 'sans' },
  scenes: [
    { n: 1, startSec: 0, durationSec: 3, spec: { type: 'kinetic', lines: ['Your prompts', 'are too long'], emphasis: 'too long' } },
    { n: 2, startSec: 3, durationSec: 4, spec: { type: 'bar_chart', title: 'Tokens per request', unit: 'k', bars: [{ label: 'Before', value: 12 }, { label: 'After', value: 3 }] } },
  ],
  captions: [{ start: 0.2, end: 2.8, words: [{ text: 'Your', start: 0.2, end: 0.6 }, { text: 'prompts', start: 0.6, end: 1.3 }, { text: 'are', start: 1.3, end: 1.6 }, { text: 'too', start: 1.6, end: 2 }, { text: 'long', start: 2, end: 2.8 }] }],
};

// Open in Remotion Studio for layout work: npx remotion studio renderers/remotion/index.ts
export const Root: React.FC = () => (
  <Composition
    id="RemotionOnly"
    component={RemotionOnlyVideo}
    defaultProps={preview}
    fps={30}
    width={1080}
    height={1920}
    durationInFrames={210}
    calculateMetadata={({ props }) => ({
      fps: props.fps,
      width: props.width,
      height: props.height,
      durationInFrames: Math.max(1, Math.ceil(totalSeconds(props.scenes) * props.fps)),
    })}
  />
);
