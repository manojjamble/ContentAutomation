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

## Upcoming (to verify against official docs before M2)

- Agent runner: prefer `@anthropic-ai/claude-agent-sdk` (`query()` streaming messages); fallback `claude -p --output-format stream-json`. Flags and options **will be checked against docs.claude.com** before writing M2 code, not assumed.
