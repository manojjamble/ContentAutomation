import { perScene, type Renderer } from '../types.ts';

/** Veo dialogue clips stitched + captions + intro/outro. One clip per scene, max 8s (Veo clip length). */
export const characterSpeaking: Renderer = {
  type: 'character-speaking',
  label: 'Veo dialogue clips',
  plan: (ctx) => perScene(ctx, 'video', 'veo', 8),
};
