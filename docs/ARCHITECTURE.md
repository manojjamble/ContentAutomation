# ChannelOps — repo structure

```
.
├── CLAUDE.md                  # conventions for Claude Code (humans + agents read this)
├── .claude/agents/*.md        # subagent definitions (topic-researcher, script-writer, …) — M2+
├── docs/
│   ├── ARCHITECTURE.md        # this file
│   └── DECISIONS.md           # running log of choices made without asking
├── shared/types.ts            # types shared by server + web (no deps)
├── server/                    # Fastify API (TypeScript, run with tsx — no build step)
│   ├── src/
│   │   ├── index.ts           # entry: open DB, seed, listen on 127.0.0.1
│   │   ├── app.ts             # buildApp() — used by index.ts and tests
│   │   ├── config.ts          # env → config
│   │   ├── db/                # better-sqlite3, migrations (PRAGMA user_version), seed
│   │   ├── repos/             # data access per table (SQL lives here)
│   │   ├── routes/            # HTTP routes, thin; validate with zod
│   │   ├── runner/            # M2: AgentRunner interface, SDK + CLI implementations, job queue
│   │   ├── pipeline/          # M3: state machine, phase definitions
│   │   ├── assets/            # M4: asset validation + inbox (chokidar watcher)
│   │   ├── media/             # M5: ffmpeg, TTS providers, captions (Whisper), Remotion render service
│   │   ├── phases/            # PhaseHandlers: research, script, review, asset_prompts, voice, assemble, qa, publish
│   │   └── publish/           # Publisher interface (folder publisher in v1)
│   └── test/                  # vitest
├── web/                       # React + Vite + Tailwind 4 + TanStack Query
│   └── src/{pages,components,api.ts}
├── renderers/<type>/          # video-type renderers: plan() (M4), assemble() (M5+)
├── renderers/remotion/        # shared Remotion project (Root, captions, types) — `npx remotion studio renderers/remotion/index.ts`
├── plugins/<name>/            # later: phase plugins discovered at startup
└── data/                      # gitignored: SQLite DB + generated work
    └── channels/<slug>/videos/<video-id>/{research,script,assets/inbox,assets/ready,voice,render,publish}/
```

Runtime: one Node process (`npm start`) serves `/api/*` and the built dashboard on http://127.0.0.1:4317.
In dev, `npm run dev` runs the API (tsx watch) and Vite (port 5173, proxies `/api`).
