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

## M3 — Pipeline

| # | Decision | Why |
|---|----------|-----|
| 28 | State machine lives in `server/src/pipeline/stateMachine.ts` as data: agent **phases** (`script`, `asset_prompts`, `voice`, `assemble`, `qa`, `publish`) with `from` / `produces`, and **human actions** (`approve_script`, `request_assets`, `assets_complete`, `mark_published`). Later milestones only add handlers. | One table to read and test; the UI gets `actions` + `gate` computed by the server. |
| 29 | **Re-run rule:** a phase can re-run whenever the video is at or past its output status (except PUBLISHED); success rewinds the video to that status and clears approval for that artifact kind. Downstream artifacts are kept but must be redone/re-approved. | Matches "any phase can be re-run" without branching history. |
| 30 | Picking a topic creates a video in **RESEARCHED** carrying a `topic_brief` (hook/angle/evidence/research job + rank). A video created from a bare title is **IDEA**. | Research is channel-level; the brief feeds the script prompt. |
| 31 | Added `videos.format` (`short` / `long`, default short). | The product targets short and long videos; the script prompt needs it. |
| 32 | `originality-reviewer` runs **automatically** after every script version (side phase `review`, doesn't move status). It can also be re-run on its own. Review = artifact kind `review` (added to the kinds list) with `meta.scriptArtifactId`, verdict and score. | You see the review before deciding; nothing is blocked on a fail — approval stays your call. |
| 33 | Reviewer gets the last 20 scripts of *other* videos on the channel (approved version preferred, else latest) **inlined in the prompt**, compacted to hook/beats/on-screen text/VO/CTA, max 2,500 chars each. | Keeps the agent tool-free (no Read access needed); 20 shorts fit easily. |
| 34 | `script-writer` and `originality-reviewer` have **no tools**, model `sonnet`. ChannelOps runs them with `--tools ""`. *Fix after M3:* interactive Claude Code treats an empty/missing `tools:` as **all tools**, so these files omit `tools:` and list `disallowedTools: Bash, Edit, Write, NotebookEdit, WebFetch, WebSearch, Agent`; the runner never sends an empty `tools` list in `--agents`. | Pure writing tasks; cheapest on plan limits. Change `model:` in the agent file if you want opus for scripts. |
| 35 | Script output is JSON (validated with zod) → `script/script.vN.json` + rendered `script.vN.md` + `prompt.vN.md`. Review → `script/review.vN.json`. | Structured scenes drive later phases (asset prompts, TTS, renderers); markdown is for you. |
| 36 | **Reject** requires notes; notes are stored on the artifact. The next script run is a *revision*: previous script + its review issues + rejection notes + any notes typed on the run button go into the prompt. | Revisions are targeted instead of starting from scratch. |
| 37 | Exactly one approved version per (video, kind). Approve moves SCRIPTED → SCRIPT_APPROVED; at SCRIPT_APPROVED you can swap which version is approved. Rejecting the approved version moves back to SCRIPTED. | Simple, explicit gate. |
| 38 | One active job per video (409 otherwise); `videos.current_phase` mirrors the active job via queue hooks. | Prevents overlapping writes to the same video folder. |
| 39 | Deleting a video removes DB rows only; files under `data/` stay. | Never destroy generated work silently. |
| 40 | `/api/artifacts/:id/content` only serves files under `DATA_DIR`. | Artifact paths come from the DB; don't let it become a file-read endpoint. |

## M4 — Assets + human gate

| # | Decision | Why |
|---|----------|-----|
| 41 | Renderers' **`plan()` is implemented now** for all four types (`renderers/<type>/index.ts`); `assemble()` comes in M5/M6. Plans: image-voice → one Flow image per scene; character-speaking / cinematic → one Veo clip per scene (≤ 8s); remotion-only → none. | The inbox needs the required-asset list to validate against; that list belongs to the renderer per the spec. |
| 42 | Asset ids are `scene-NN` (one per script scene). Names are normalised: `Scene_1.PNG`, `scene 01.png`, `scene-01.png` all → `scene-01`. Accepted: video mp4/mov/webm, image png/jpg/webp. | Forgiving for hand-saved files, strict about what ends up in `ready/`. |
| 43 | Validation checks **file content (magic bytes)**, not just the extension; empty files rejected. If `ffprobe` is available, orientation/short-clip problems are **warnings** (not rejections). | Catches wrong downloads; aspect issues may be intentional (crop later). |
| 44 | Accepted files move to `assets/ready/<id>.<ext>`; a replaced file is archived to `assets/ready/.replaced/<timestamp>-<name>` (never overwritten). Each acceptance = an `asset` artifact (`meta.assetId`, original name, bytes, warnings). Rejected files stay in the inbox with a reason; the dashboard can remove them. | History preserved; you always see why a file wasn't taken. |
| 45 | Two ways in, one code path: **drag-drop upload** (multipart → inbox, temp `.part` name until complete) and the **chokidar watcher** on `data/channels/**/assets/inbox` (`awaitWriteFinish`, also processes files dropped while the server was off). Processing is serialized per video. | Use whichever is handier (Finder or browser). |
| 46 | `ASSET_PROMPTS_READY` is a pass-through: the asset-prompts phase immediately opens `WAITING_ASSETS`. When every required asset is ready the video moves to `ASSETS_READY` automatically. remotion-only skips the agent and the gate (straight to `ASSETS_READY`). | Fewer clicks; the gate is "drop the files", not "press a button". |
| 47 | Gate call-to-action is computed: "Drop 5 Flow images named scene-01..05 — 2/5 ready, missing …". Same text in Overview's "Needs your action". | Spec: clear call to action at human gates. |
| 48 | **Channel style sheet** saved at `data/channels/<slug>/style-sheet.json`, fed back into every asset-prompts run ("reuse exactly, only add characters"). If the agent changes it, the old one is archived with a timestamp. | Consistent characters/look across videos. |
| 49 | Prompts are written to `assets/prompts.vN.json` + `.md` + numbered copy-ready files `assets/prompts.vN/scene-NN.<veo|flow>.txt`; the dashboard has per-asset and "copy all" buttons. | Spec: numbered files you can copy. |
| 50 | `asset-prompt-writer`: no tools (same `disallowedTools` pattern), model sonnet; server checks it wrote a prompt for every required id. | Minimal access; fail loudly instead of a silently missing scene. |
| 51 | Ready assets are served for preview with HTTP Range support; only plain file names inside `assets/ready` are served. | Video seeking in the browser; no path traversal. |

## M5 — First renderer (remotion-only) + TTS + captions

Checked against the installed tools, not memory: `edge-tts --help` (7.4), faster-whisper 1.2 source (`WhisperModel(model, device, compute_type)`, `transcribe(audio, language, word_timestamps)`), Remotion 4.0.548 type definitions (`bundle`, `selectComposition`, `renderMedia`, `makeCancelSignal`).

| # | Decision | Why |
|---|----------|-----|
| 52 | **Voice and captions are code steps, not LLM agents** (phase `voice`, shown as `tts` in job lists). `caption-generator` from the spec is implemented as code: Whisper → word timings → grouped, word-highlighted captions burned in by Remotion, plus an `.srt`. | Deterministic, free, and reproducible; an LLM adds nothing to transcription. |
| 53 | `remotion-composer` **does not write Remotion code**. It returns JSON scene specs from a fixed, tested component library (kinetic, bullets, big_number, bar_chart, code, quote, flow, comparison) + a channel theme. Invalid/missing specs fall back to the scene's on-screen text with a warning. | LLM-written React per video would break renders; specs are validated and still give the agent creative control. |
| 54 | Theme saved per channel in `data/channels/<slug>/remotion-theme.json` and reused (like the asset style sheet). | Visual consistency across a channel. |
| 55 | **Timing is voice-driven**: TTS per scene, each scene lasts its speech + 0.4s (min 1.5s); silent scenes keep the planned length. One 48 kHz voice track is built with ffmpeg; captions use the same timeline. | Video always matches narration; no drift. |
| 56 | Remotion renders a **silent** H.264 mp4; ffmpeg muxes the voice with loudness normalisation (`loudnorm` to −14 LUFS, −1.5 dBTP) and `+faststart`. | Keeps Remotion free of per-video asset serving; audio mixing (music/ducking in M6) stays in ffmpeg. |
| 57 | The Remotion bundle is built once per server process and reused. `REMOTION_BROWSER` points at an existing headless Chrome; otherwise Remotion downloads its own on first render. | Bundling is the slow part (~10s); offline/cloud machines can use a local browser. |
| 58 | TTS behind `TtsProvider`: `edge` (default, `edge-tts` CLI) and `silent` (offline placeholder sized like speech, for tests/trying the flow). Voice per channel (`channels.tts_voice`, migration 004) with language defaults (en → en-US-AndrewNeural, hi → hi-IN-SwaraNeural, …). | Pluggable as specified; the Hindi channel gets a Hindi voice. |
| 59 | Captions setting `auto` (default) = faster-whisper, falling back to **estimated timing** from the script text when Whisper/model isn't available (logged as a warning, shown in the UI). `whisper` = fail instead; `estimate` = never call Whisper. Model default `base`. | The pipeline never blocks on Whisper setup; exact sync once it's installed. |
| 60 | Renders use system fonts (no Google Fonts at render time). | Renders work offline; add local font files later if a channel needs a specific face. |
| 61 | Outputs: `voice/v{N}/scene-NN.*`, `voice/voice.vN.wav`, `voice/captions.vN.{json,srt}`, `render/composition.vN.json`, `render/video.vN.mp4`. Artifacts: `voiceover` (timeline in meta), `captions`, `render`. One export per video in its own format (9:16 short / 16:9 long); dual-aspect export comes with ffmpeg-assembler in M6. | Versioned like every other artifact. |
| 62 | Video files are served from `/api/videos/:id/files/*` (inside the video folder only, Range support, `?download=1`). | Preview + download in the dashboard. |
| 63 | Remotion licence: free for individuals and small companies (the Remotion licence sets the threshold; check remotion.dev/license if your company grows). | Heads-up, not a code decision. |

## M6 — More renderers

| # | Decision | Why |
|---|----------|-----|
| 64 | **`ffmpeg-assembler` is code**, not an LLM agent (`renderers/ffmpeg/`: clips, stitch, audio, ASS captions, outputs). Jobs still show `ffmpeg-assembler` as the agent name. Like captions in M5, assembly is deterministic work an LLM can only make less reliable. | Same reasoning as decision 52. |
| 65 | image-voice: each still → Ken Burns clip via `zoompan` on a 3× pre-upscaled, cover-cropped frame (smooth motion), motions cycle zoom-in / pan-right / zoom-out / pan-left; 0.35s crossfades that **start at scene boundaries** (clips are extended by the fade) so total length = voice timeline. | Keeps captions/voice sync exact while still having transitions. |
| 66 | Burned-in captions for ffmpeg renders use **ASS via libass** (ffmpeg `subtitles` filter), one event per spoken word with that word in the accent colour — same look as the Remotion captions. Accent = channel Remotion theme accent if present, else yellow. Generated per output resolution. | Works without a browser; consistent style across video types. |
| 67 | **Background music**: drop tracks into `data/channels/<slug>/music/`; one is picked per video deterministically (hash of video id), looped/trimmed, set to `musicVolumeDb` (default −18 dB) and **ducked under the voice with `sidechaincompress`**; final mix loudness-normalised to −14 LUFS. No music folder = voice only. | Spec: music ducking; no licensing guesses — you choose the tracks. |
| 68 | **Dual-aspect export** (setting, default on): ffmpeg renders get the other aspect as a blurred-fill fit (`gblur` cover behind the full frame) with captions re-laid for that resolution; remotion-only re-renders the composition at the other size (its layout is responsive). Files: `video.vN.mp4` (native) + `video.vN.16x9.mp4` / `.9x16.mp4`; listed in the render artifact's `meta.outputs`. | Spec: export 9:16 and 16:9. |
| 69 | Intermediates live in `render/.work-vN/` and are deleted after each assembly (also on failure). | Disk stays tidy; final files are versioned and kept. |
| 70 | Renderers declare an **audio plan**: `speech` = `tts` or `clips`, `timing` = `speech` or `clips`. character-speaking = clips/clips: Veo generates the dialogue, so there's **no TTS**; the voice track is the clips' own audio (a clip without audio is a warning, that line is silent), and each scene lasts exactly its clip. | Veo 3 dialogue clips already carry the performance; re-voicing them would desync lips. |
| 71 | character-speaking uses **hard cuts** (no crossfades) to keep dialogue continuity. | Fades over speech read as glitches. |
| 72 | **Intro/outro**: optional `data/channels/<slug>/brand/intro.mp4` / `outro.mp4`, normalised to the frame and added to character-speaking (and cinematic) videos with their own audio; music and captions cover the main part only (captions shifted by the intro length). If absent, nothing is added — no auto-generated title card. | Your branding, your files; no generic template intros. |
| 73 | cinematic = tts/clips: clips set the pace; narration (only scenes with voiceover) is TTS placed at scene starts; if a line is longer than its clip the scene is extended (+0.2s) by **holding the last frame**. Clips' own sound becomes an ambient bed at −12 dB; music ducks under the narration; 0.5s crossfades; same branding as character-speaking. | Veo clips are ≤ 8s and can't be retimed without artifacts; holding a frame is the least noticeable fix. |
| 74 | Clips of the wrong aspect are **cover-cropped** into the frame (no letterboxing) — the asset inbox already warns on orientation (M4). | Shorts must fill the screen. |

## M7 — Polish

| # | Decision | Why |
|---|----------|-----|
| 75 | **`qa-checker` is code** (ffprobe + `ebur128` + `silencedetect`), no LLM: format/codecs per output, duration vs platform (short > 60s warns, > 180s fails — platform limits change, so it's a prompt to check, not a rule), duration vs voice timeline (±0.5s pass / ±1.5s warn), loudness (−14 ±1.5 LUFS), true peak (≤ −1 dBTP), dead air (≥ 2s gaps), caption ordering/range, caption-vs-script agreement when Whisper ran (≥ 80% words), all assets supplied, asset warnings. Saved as `render/qa.vN.json` (artifact `qa`). | Everything in the spec's checklist is measurable; numbers beat opinions. |
| 76 | QA **pass/warn** moves the video to QA_PASSED; **fail** keeps it at ASSEMBLED with a "QA found problems" gate (also in Needs-your-action). You can fix and re-run, or **Accept anyway** with a required reason (human action `accept_qa`, reason stored on the QA record). | A failed check shouldn't silently block a deliberate choice, but it must be a conscious one. |
| 77 | `metadata-writer` (agent, no tools) writes copy per channel platform: YouTube Shorts / long-form YouTube (title, description, hashtags, tags), Instagram Reels (caption + hashtags, no title), Facebook Reels / video. The server enforces hard limits (YouTube title 100, description 5,000; Instagram caption 2,200 incl. hashtags) by trimming at a word boundary with a warning, strips `#`, de-dupes hashtags, requires every platform, and warns when two platforms got identical copy. Previous published titles are passed in to avoid repetition. | Spec: differentiated, not copy-pasted; limits are enforced, not hoped for. |
| 78 | **Publish folder** `publish/vN/`: the video per needed aspect (hard link to the render when possible, else copy) named `<date>-<title>.<9x16|16x9>.mp4`, `youtube.txt` / `instagram.txt` / `facebook.txt` paste-ready, `metadata.json`, captions `.srt`, `thumbnail.jpg` (frame at 1s). Shorts/Reels use 9:16; long-form YouTube/Facebook use 16:9; Instagram always 9:16 (warns if that aspect wasn't exported). | Spec: v1 outputs a folder + copy buttons. |
| 79 | `Publisher` interface with a `FolderPublisher` (v1). API/Metricool/Buffer publishers can implement it later without touching the pipeline. **Mark as published** is a human action that records `published_at` and optional post URLs per platform (migration 005). | Spec section 8. |
| 80 | **Scheduling**: `scheduled_at` per video (set on the video page or booked from the Schedule page). "Next slot" parses the channel's free-text posting schedule (`Mon/Wed/Fri 18:00`, `Daily 10:00`, `Weekdays 9:30 & 17:00`, `Tue, Thu 4pm`) in `shared/schedule.ts` and suggests the next time that's ≥ 1h from anything already booked on that channel — computed in the browser so it's in your local time zone. The Schedule page shows a 14-day board, overdue items (date passed, not published) and ready-but-unscheduled videos. Nothing auto-posts in v1. | Spec: scheduling view; posting stays manual (section 8). |
| 81 | **Stats** come straight from the `jobs`/`videos` tables (no extra tracking): per agent/phase (jobs, success/fail, avg and total duration, estimated cost), per channel, per day, videos per stage, published in 7/30 days and average idea→published time. Tables only. | Spec: usage/duration stats, to keep an eye on plan usage. |
