# ChannelOps

Local dashboard that orchestrates Claude Code agents to produce short/long videos for YouTube, Instagram and Facebook — with human gates for script approval and Veo/Flow assets.

## Requirements

- Node.js 20+, and [Claude Code](https://code.claude.com) installed and logged in (`claude`)
- `ffmpeg` + `ffprobe` on PATH
- Python 3 with `pip install edge-tts faster-whisper` (voice + exact caption timing; Whisper downloads its model on first use)
- Remotion downloads a headless Chrome on the first render (or set `REMOTION_BROWSER`)

## Quick start

```bash
npm install
cp .env.example .env
npm run dev        # dashboard: http://127.0.0.1:5173
```

Production-style (single process): `npm run build && npm start` → http://127.0.0.1:4317

Agents run through your local Claude Code CLI (`claude` must be installed and logged in). To click through without using your plan, set **Settings → Agent runner → mock**.

### The flow

Channel → **Generate topic ideas** → *Use topic* → **Write script** (+ automatic originality review) → **approve** → **Write asset prompts** → drop your Veo/Flow files → **Generate voiceover** (+ captions) → **Assemble video** → **QA check** → **Write metadata & publish folder** → upload from `publish/vN/` → **Mark as published**. Every step shows a live log and can be retried or re-run.

On first run the database (`data/channelops.db`) is created and seeded with 3 demo channels.

## Status
- [x] M1 Skeleton — Fastify + SQLite + React shell, channels CRUD, seed data
- [x] M2 Runner — AgentRunner (CLI / SDK / mock), job queue with concurrency limit, topic-researcher, live SSE logs, retry/cancel, Settings
- [x] M3 Pipeline — state machine, pick topic → video, script-writer + auto originality review, approve/reject with notes, versioned artifacts, Kanban + video page
- [x] M4 Assets — asset-prompt-writer with channel style sheet, copy-ready prompts, drag-drop + watched inbox with validation, WAITING_ASSETS gate
- [x] M5 First renderer — remotion-only: TTS voice → Whisper captions → remotion-composer scene specs → Remotion render → mp4 with loudness-normalised voice
- [x] M6 More renderers — image-voice (Ken Burns), character-speaking (Veo dialogue, intro/outro), cinematic (ambient + narration); music ducking; 9:16 + 16:9 exports
- [x] M7 Polish — qa-checker, metadata-writer + publish folder, mark published, schedule view with next-slot booking, usage/duration stats
