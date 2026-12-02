import { z } from 'zod';
import { RUNNER_KINDS, type Settings } from '../../shared/types.ts';
import { config } from './config.ts';
import type { DB } from './db/index.ts';

export const settingsPatchSchema = z
  .object({
    agentConcurrency: z.number().int().min(1).max(8),
    runner: z.enum(RUNNER_KINDS),
    model: z.string().max(100),
    maxTurns: z.number().int().min(0).max(200),
    ttsProvider: z.enum(['edge', 'silent']),
    ttsRate: z.string().regex(/^[+-]\d{1,3}%$/, 'like +0% or +10%'),
    captionProvider: z.enum(['auto', 'whisper', 'estimate']),
    whisperModel: z.enum(['tiny', 'base', 'small', 'medium', 'large-v3']),
    musicVolumeDb: z.number().min(-40).max(0),
    exportBothAspects: z.boolean(),
  })
  .partial();

/** Runtime settings: DB overrides on top of .env defaults. Secrets never live here. */
export class SettingsStore {
  constructor(private db: DB) {}

  defaults(): Settings {
    return {
      agentConcurrency: config.agentConcurrency,
      runner: (RUNNER_KINDS as readonly string[]).includes(config.agentRunner) ? (config.agentRunner as Settings['runner']) : 'cli',
      model: config.agentModel,
      maxTurns: config.agentMaxTurns,
      ttsProvider: process.env.TTS_PROVIDER === 'silent' ? 'silent' : 'edge',
      ttsRate: '+0%',
      captionProvider: 'auto',
      whisperModel: 'base',
      musicVolumeDb: -18,
      exportBothAspects: true,
    };
  }

  get(): Settings {
    const rows = this.db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
    const overrides = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
    return { ...this.defaults(), ...settingsPatchSchema.parse(overrides) };
  }

  update(patch: z.infer<typeof settingsPatchSchema>): Settings {
    const stmt = this.db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    this.db.transaction(() => {
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) stmt.run(k, JSON.stringify(v));
    })();
    return this.get();
  }
}
