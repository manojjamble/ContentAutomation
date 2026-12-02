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

## Agents
Subagents live in `.claude/agents/*.md`, one focused job each, minimal tool access (`tools:` frontmatter is enforced by the runner via `--tools`/`--allowedTools`).
The agent file holds the role; the per-job prompt (built in `server/src/phases/*`) holds the data and the output contract.
Runners: `server/src/runner/` (cli = `claude -p` stream-json, sdk, mock). Phases implement `PhaseHandler` and are registered in `server/src/app.ts`.
Agents write outputs only inside the video's folder they are given, as the file names the phase specifies.
Agents are config in `main`, not feature branches.

## Pipeline
- State machine: `server/src/pipeline/stateMachine.ts` (phases + human gates). Service: `server/src/pipeline/service.ts`.
- To add a phase: write `server/src/phases/<phase>.ts` exporting a `PhaseHandler` (+ a mock output fn), add the agent file, register both in `server/src/app.ts`. The UI picks it up from `actions`.
- Artifacts are versioned per (video, kind): `<kind>.vN.*` files in the video folder, never overwritten.
