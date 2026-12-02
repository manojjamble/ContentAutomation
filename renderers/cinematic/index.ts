import { perScene, type Renderer } from '../types.ts';

/** Veo clips + music + transitions + captions. One clip per scene, max 8s. */
export const cinematic: Renderer = {
  type: 'cinematic',
  label: 'Veo cinematic clips',
  plan: (ctx) => perScene(ctx, 'video', 'veo', 8),
};
