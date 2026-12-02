import { pathToFileURL } from 'node:url';
import type { DB } from './index.ts';
import { ChannelRepo, type ChannelInputParsed } from '../repos/channels.ts';

export const SEED_CHANNELS: ChannelInputParsed[] = [
  {
    slug: 'tiny-history',
    name: 'Tiny History',
    niche: 'Surprising 60-second stories from world history',
    language: 'en',
    platforms: ['youtube', 'instagram', 'facebook'],
    brand_voice:
      '- Curious, warm storyteller; never lecturing\n- Open with a concrete, surprising image\n- Short sentences, present tense\n- End with a question that invites comments',
    visual_style:
      '- Painterly, warm sepia palette with deep teal accents\n- Slow Ken Burns moves on illustrations\n- Bold serif captions, max 5 words per line',
    default_video_type: 'image-voice',
    posting_schedule: 'Mon/Wed/Fri 18:00',
    tts_voice: '',
  },
  {
    slug: 'byte-sized-ai',
    name: 'Byte-Sized AI',
    niche: 'Practical AI tools and concepts explained simply for developers',
    language: 'en',
    platforms: ['youtube', 'instagram'],
    brand_voice:
      '- Direct, friendly senior-dev tone\n- Show, then explain\n- No hype words ("revolutionary", "game-changer")\n- One actionable takeaway per video',
    visual_style:
      '- Dark UI, neon green + white\n- Animated diagrams and code snippets\n- Monospace captions',
    default_video_type: 'remotion-only',
    posting_schedule: 'Tue/Thu 16:00',
    tts_voice: 'en-US-AndrewNeural',
  },
  {
    slug: 'nani-ki-kahaniyan',
    name: 'Nani Ki Kahaniyan',
    niche: 'Animated moral stories for kids told by a grandmother character',
    language: 'hi',
    platforms: ['youtube', 'facebook'],
    brand_voice:
      '- Gentle, affectionate grandmother narrator\n- Simple Hindi, a few English words OK\n- Every story ends with a one-line moral',
    visual_style:
      '- Soft 3D animated look, pastel colours\n- Recurring character: Nani (70s, round glasses, maroon shawl)\n- Large rounded captions',
    default_video_type: 'character-speaking',
    posting_schedule: 'Daily 10:00',
    tts_voice: 'hi-IN-SwaraNeural',
  },
];

/** Insert demo channels only into an empty database. Returns the number inserted. */
export function seedIfEmpty(db: DB): number {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM channels').get() as { n: number };
  if (n > 0) return 0;
  const repo = new ChannelRepo(db);
  db.transaction(() => SEED_CHANNELS.forEach((c) => repo.create(c)))();
  return SEED_CHANNELS.length;
}

// `npm run seed`
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { config } = await import('../config.ts');
  const { openDb } = await import('./index.ts');
  const db = openDb(config.dbPath);
  const inserted = seedIfEmpty(db);
  console.log(inserted ? `Seeded ${inserted} channels into ${config.dbPath}` : 'Channels already exist; nothing seeded.');
  db.close();
}
