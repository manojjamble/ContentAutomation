import { perScene, type Renderer } from '../types.ts';
import { assembleCinematic } from './assemble.ts';

/** Veo clips + music + transitions + captions. One clip per scene, max 8s. */
export const cinematic: Renderer = {
  type: 'cinematic',
  label: 'Veo cinematic clips',
  plan: (ctx) => perScene(ctx, 'video', 'veo', 8),
  audio: { speech: 'tts', timing: 'clips' }, // sparse narration over clips; clips set the pace
  assemble: assembleCinematic,
};
