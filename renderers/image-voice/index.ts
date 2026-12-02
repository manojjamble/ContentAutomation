import { perScene, type Renderer } from '../types.ts';
import { assembleImageVoice } from './assemble.ts';

/** Flow images + zoom/pan animation + TTS voiceover + captions. */
export const imageVoice: Renderer = {
  type: 'image-voice',
  label: 'Flow images + voiceover',
  plan: (ctx) => perScene(ctx, 'image', 'flow'),
  assemble: assembleImageVoice,
};
