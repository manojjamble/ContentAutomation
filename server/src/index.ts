import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db/index.ts';
import { seedIfEmpty } from './db/seed.ts';

fs.mkdirSync(config.dataDir, { recursive: true });
const db = openDb(config.dbPath);
const seeded = seedIfEmpty(db);

const { app, queue, inbox } = await buildApp({ db, webDist: config.webDist, logger: true });
if (seeded) app.log.info(`Seeded ${seeded} demo channels`);

await app.listen({ host: config.host, port: config.port });
queue.recover();
await inbox.start(path.join(config.dataDir, 'channels'));
app.log.info('Watching asset inboxes under data/channels');

const shutdown = async () => {
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
