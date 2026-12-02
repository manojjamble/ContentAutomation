# ChannelOps — conventions

Local-first dashboard (Fastify + SQLite + React) that orchestrates Claude Code subagents to produce videos.
See `docs/ARCHITECTURE.md` for layout and `docs/DECISIONS.md` for why things are the way they are.

## Commands
- `npm run dev` — API (tsx watch, :4317) + Vite (:5173)
- `npm test` — vitest (server/test)
- `npm run typecheck` — tsc for server and web
- `npm run build && npm start` — single process on http://127.0.0.1:4317

## Code conventions
- TypeScript everywhere, ESM, explicit `.ts` import extensions.
- Types shared between server and web go in `shared/types.ts` (no runtime deps there).
- SQL lives in `server/src/repos/*`; routes stay thin and validate input with zod.
- Schema changes = append a new entry to `server/src/db/migrations.ts`. Never edit a shipped migration.
- Server binds to 127.0.0.1 only. Never commit secrets; config via `.env` (see `.env.example`).
- Record any non-obvious choice in `docs/DECISIONS.md`.

## Generated work (gitignored)
`data/channels/<slug>/videos/<video-id>/{research,script,assets/inbox,assets/ready,voice,render,publish}/`

## Agents (M2+)
Subagents live in `.claude/agents/*.md`, one focused job each, minimal tool access.
Agents write outputs only inside the video's folder they are given, as the file names the phase specifies.
Agents are config in `main`, not feature branches.
