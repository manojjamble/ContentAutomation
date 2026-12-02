import type { VideoType } from '../shared/types.ts';
import { characterSpeaking } from './character-speaking/index.ts';
import { cinematic } from './cinematic/index.ts';
import { imageVoice } from './image-voice/index.ts';
import { remotionOnly } from './remotion-only/index.ts';
import type { Renderer } from './types.ts';

export const RENDERERS: Record<VideoType, Renderer> = {
  'image-voice': imageVoice,
  'character-speaking': characterSpeaking,
  cinematic,
  'remotion-only': remotionOnly,
};

export const getRenderer = (t: VideoType): Renderer => RENDERERS[t];
export type { Renderer } from './types.ts';
