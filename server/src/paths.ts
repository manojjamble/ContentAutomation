import path from 'node:path';
import { config } from './config.ts';

/** Filesystem layout for generated work (all under DATA_DIR, gitignored). */
export const paths = {
  channel: (slug: string) => path.join(config.dataDir, 'channels', slug),
  research: (slug: string, jobId: string) => path.join(config.dataDir, 'channels', slug, 'research', jobId),
  video: (slug: string, videoId: string) => path.join(config.dataDir, 'channels', slug, 'videos', videoId),
  logs: () => path.join(config.dataDir, 'logs'),
};

export const VIDEO_SUBDIRS = ['research', 'script', 'assets/inbox', 'assets/ready', 'voice', 'render', 'publish'];
