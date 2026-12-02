# Decisions

Choices made without asking, because they were reversible or low-impact. Newest at the bottom of each milestone.

## M1 — Skeleton

| # | Decision | Why |
|---|----------|-----|
| 1 | **Single npm package**, folders `server/`, `web/`, `shared/` instead of npm workspaces. | One `node_modules`, one `package.json`, less tooling. Can split later if needed. |
| 2 | **No server build step**: run TypeScript directly with `tsx` (dev and `npm start`). `tsc --noEmit` for typechecking. | Local-only app; removes a compile/output-dir step. Imports use explicit `.ts` extensions. |
| 3 | **better-sqlite3 + hand-written SQL**, no ORM (Drizzle skipped). Migrations are an append-only array applied via `PRAGMA user_version`. | Five tables, synchronous API, zero codegen. Easy to read and to test with `:memory:`. |
| 4 | **Full schema created in migration 001** (channels, videos, jobs, artifacts, events), even though M1 only uses `channels`. | Schema is just DDL; avoids reshaping tables milestone-by-milestone. No later-milestone *behaviour* was built. |
| 5 | `channels.platforms` stored as a **JSON text array**. | SQLite has no arrays; it's never queried by element. |
| 6 | `jobs.channel_id` column added (not in spec). | `topic-researcher` jobs belong to a channel before any video exists. |
| 7 | `jobs.status` also allows `cancelled`. | Live-jobs page has a cancel button; "failed" would be misleading. |
| 8 | Channel ids are integers; video/job ids will be short text ids. | Video ids appear in folder paths (`data/channels/<slug>/videos/<id>`). |
| 9 | **zod** for request validation; 400 with issue list on failure, 409 on duplicate slug. | Small, type-inferring, shared shape with UI errors. |
| 10 | **Tailwind 4** via `@tailwindcss/vite` (no PostCSS/tailwind config files); component classes via `@utility`. | Fewest config files. |
| 11 | React Router for pages; TanStack Query for server state; no global state library. | Matches spec; nothing else needed. |
| 12 | Server listens on **127.0.0.1:4317** (hardcoded host, `PORT` env). Vite dev on 127.0.0.1:5173. | Spec: loopback only, no auth. |
| 13 | DB auto-seeds 3 demo channels **only when empty** (`npm run seed` does the same). | Instant usable dashboard on first run; never overwrites your data. |
| 14 | Git: this cloud session must commit to branch `claude/fervent-mayer-oevvfi` rather than `main`. Merge it into `main` locally (or via PR) after review. | Environment constraint; agents still live in `main` as config files once merged. |

## M2 — Runner

Docs checked on 2026-12-02: code.claude.com/docs/en/{cli-reference, agent-sdk/typescript, sub-agents, agent-sdk/subagents}; local CLI `claude --help` (v2.1.334); SDK `@anthropic-ai/claude-agent-sdk` 0.3.334 types.

| # | Decision | Why |
|---|----------|-----|
| 15 | **Default runner = CLI** (`claude -p`), SDK and mock selectable in Settings. | The SDK docs document API-key auth (`ANTHROPIC_API_KEY`) and state third-party products may not offer claude.ai login via the SDK. The CLI uses *your own* Claude Code login, so runs count against your plan as intended. |
| 16 | CLI invocation: `claude -p <prompt> --output-format stream-json --verbose --agents <json> --agent <name> --permission-mode dontAsk --no-session-persistence [--model] [--max-turns] --tools <list> --allowedTools <list…>` | All flags from the CLI reference. `--verbose` is paired with stream-json in every doc example. Prompt comes right after `-p` because `--tools`/`--allowedTools` are variadic. |
| 17 | Agent definitions are read from `.claude/agents/<name>.md` by our server and passed explicitly (`--agents` JSON / SDK `agents` + `agent`), plus `--tools` = the file's `tools`. | Doesn't depend on project-agent discovery from the job's cwd (which lives under `data/`), and enforces minimal tools even if frontmatter tools weren't applied to a main-thread agent. |
| 18 | `--permission-mode dontAsk` + `--allowedTools` = exactly the agent's tools. Never `bypassPermissions`. | Headless runs must never block on a prompt; anything not pre-approved is denied. |
| 19 | `--max-turns` is opt-in (Settings, default 0 = omitted). | It's in the docs but not in `claude --help` v2.1.334; if your CLI rejects it, leave it at 0. |
| 20 | `topic-researcher` has tools `WebSearch, WebFetch` only and returns JSON in its final message; **the server** validates it (zod) and writes `topics.json`. | Minimal tool access (no Write). Output contract lives in the prompt; role lives in the agent file. |
| 21 | Topic research output: `data/channels/<slug>/research/<job-id>/{prompt.md,topics.json}`. Not stored in `artifacts` (that table requires a video). | Research happens before a video exists. Picking a topic → video is M3. |
| 22 | Queue is in-process, persisted in `jobs`. FIFO, concurrency read live from Settings. On boot, jobs left `running` are marked failed ("server restarted"); queued jobs resume. | Simple and survives restarts without a broker. |
| 23 | **Retry creates a new job** with the same input; the failed attempt stays for history. Cancel = abort signal → SIGTERM, SIGKILL after 5s. | Keeps logs of every attempt. |
| 24 | Live logs: normalized events in `events` table + SSE (`/api/jobs/:id/stream`, replays with `Last-Event-ID`); raw stream-json transcript to `data/logs/<job-id>.jsonl`. Partial (token) messages are not requested. | Replay on reconnect without duplicates; DB stays small. |
| 25 | Global SSE `/api/stream` broadcasts job status changes; the UI just invalidates TanStack queries. | One mechanism keeps overview, channel and jobs pages fresh. |
| 26 | Settings (concurrency, runner, model, max turns) stored in a `settings` table, defaults from `.env`. Secrets stay in `.env` only. | Editable from the dashboard without restarts. |
| 27 | `cost_estimate` = `total_cost_usd` from the result message. | Docs call it an estimate; on a subscription it's notional, still useful for comparing runs. |
