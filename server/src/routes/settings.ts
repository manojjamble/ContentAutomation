import type { FastifyInstance } from 'fastify';
import { listAgentDefs } from '../runner/agentDefs.ts';
import { settingsPatchSchema, type SettingsStore } from '../settings.ts';

export async function settingsRoutes(app: FastifyInstance, o: { store: SettingsStore; agentsDir: string; onChange: () => void }) {
  app.get('/api/settings', async () => o.store.get());
  app.patch('/api/settings', async (req) => {
    const s = o.store.update(settingsPatchSchema.parse(req.body));
    o.onChange();
    return s;
  });
  app.get('/api/agents', async () =>
    listAgentDefs(o.agentsDir).map(({ name, description, tools, model }) => ({ name, description, tools, model })),
  );
}
