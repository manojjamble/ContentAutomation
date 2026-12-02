# ChannelOps

Local dashboard that orchestrates Claude Code agents to produce short/long videos for YouTube, Instagram and Facebook — with human gates for script approval and Veo/Flow assets.

## Quick start

```bash
npm install
cp .env.example .env
npm run dev        # dashboard: http://127.0.0.1:5173
```

Production-style (single process): `npm run build && npm start` → http://127.0.0.1:4317

On first run the database (`data/channelops.db`) is created and seeded with 3 demo channels.

## Status
- [x] M1 Skeleton — Fastify + SQLite + React shell, channels CRUD, seed data
- [ ] M2 Runner · [ ] M3 Pipeline · [ ] M4 Assets · [ ] M5 First renderer · [ ] M6 Renderers · [ ] M7 Polish
