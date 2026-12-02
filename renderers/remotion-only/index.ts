import type { Renderer } from '../types.ts';
import { assembleRemotionOnly } from './assemble.ts';

/** Animated text/charts/diagrams + TTS voiceover. Everything is code-rendered: no human assets. */
export const remotionOnly: Renderer = {
  type: 'remotion-only',
  label: 'Code-rendered animation',
  plan: () => [],
  assemblerAgent: 'remotion-composer',
  assemble: assembleRemotionOnly,
};
