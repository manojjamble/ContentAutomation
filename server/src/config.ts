import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function int(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  // Bind to loopback only: v1 has no auth.
  host: '127.0.0.1',
  port: int('PORT', 4317),
  dataDir: path.resolve(ROOT_DIR, process.env.DATA_DIR ?? 'data'),
  dbPath: path.resolve(ROOT_DIR, process.env.DB_PATH ?? 'data/channelops.db'),
  agentConcurrency: int('AGENT_CONCURRENCY', 2),
  webDist: path.resolve(ROOT_DIR, 'web/dist'),
};
