# Dione maintainer and debugging guide

Use this document to locate the code behind a feature, follow requests across the browser and server, and preserve project invariants while debugging or making changes. It describes the repository as it exists now. Source files and `skills/README.md` are authoritative if a path or behavior changes.

## 1. Product and runtime at a glance

Dione is a self-hosted Next.js app. It provides a browser chat workspace, account sign-in, per-user settings, persistent chat history, five work modes, model tools, Python skills, image and web search, voice, role-play characters, chess, media playback, file workspaces, and an optional host PC bridge. It does not bundle an AI model. Users configure an OpenAI-compatible chat endpoint and may configure separate endpoints for other providers.

The Next app serves both the UI and server route handlers. Most feature requests follow this path:

```text
browser component
  -> components/chat/ai.ts or a focused settings/feature client
  -> app/api/<feature>/route.ts
  -> auth + validation + user-scoped settings/data
  -> lib/ implementation (AI, persistence, file, provider, or skill bridge)
  -> JSON response or typed chat stream
  -> browser state + component renderer
```

Keep the request and response contract consistent across every step. A correct server change is incomplete if the client parser or renderer still expects the old shape.

## 2. Chat request and streaming flow

1. `app/page.tsx` mounts `components/chat/ChatWorkspace.tsx`.
2. `ChatWorkspace` loads `/api/auth/me`, `/api/chat`, `/api/settings`, and RP characters, then owns the selected conversation, mode, messages, uploads, chat activity, and artifacts.
3. `components/chat/ai.ts` sends chat requests and parses Server-Sent Events (SSE) whose `data:` field contains a JSON event. Its event type comes from `interface/chat.ts`.
4. `app/api/chat/route.ts` validates the request, authenticates, scopes conversation access to the user, persists the incoming message, and hands normal turns to `lib/ai/brain.ts`. The same route also handles chess actions.
5. `lib/ai/brain.ts` loads user settings and scoped context, builds system and mode instructions, optionally asks `lib/ai/decision.ts` to choose capabilities, calls the configured chat-completions endpoint, executes tools, and continues the model/tool loop.
6. Server events include task state, status/progress, tool start/result, vision action, permission request, skill artifact, done, and error. `ChatWorkspace` and components such as `ActivityCard`, `MessageBubble`, `SkillArtifacts`, `VisionGallery`, and `PermissionCard` render the results.

When debugging a turn, inspect the boundary in order: browser request and selected conversation → route validation/auth → loaded settings/history → capability plan/tool call → provider response/tool result → emitted stream events → client parser and UI. Provider retry behavior is in `lib/ai/provider-retry.ts`; public chat error translation is in `app/api/chat/route.ts`.

### Modes

`ChatMode` is declared in `interface/chat.ts`; labels and descriptions are in `components/chat/types.ts`. Prompt files live in `lib/ai/workplace/modes/` (`rp.md`, `coding.md`, `agentic.md`, `live.md`, `chess.md`). Mode affects instructions, conversation context, memory retrieval, and sometimes UI flow. It is not an access-control boundary: the skill registry exposes discovered skills across modes. Cross-mode conversation lookup is an explicit per-message feature and is separate from skill access.

## 3. Data, settings, and files

### SQLite access layers

The default runtime database is `data/app.db`. Several modules open it directly, so preserve the shared path and user scoping:

| Data | Implementation | Details |
| --- | --- | --- |
| Users and base chat settings | `prisma/schema.prisma`, `prisma/migrations/`, `lib/db.ts` | Prisma `User` and `Settings` models. The schema points at `data/app.db`. |
| Extended per-user settings | `lib/setting/settings.ts` | `VoiceSettings` is created and read with raw SQL through Prisma; non-base fields such as decision, search, voice, RP, PC path, and persona settings are JSON in that table. |
| Chats and conversation state | `lib/ai/memory.ts` | `better-sqlite3` tables for sessions, messages, artifacts, task state, chess, RP characters, player history, long-term memory, and FTS indexes. |
| Vision searches and feedback | `lib/ai/vision/store.ts` | `better-sqlite3` tables for search sessions, saved images, feedback, and query cache. Defaults to `data/app.db`; `HINA_VISION_DB_PATH` can override this database path. |

The auth and chat tables are not all represented in Prisma migrations. `memory.ts` and the vision store create and evolve their tables at runtime. For schema changes, first find which implementation owns the table; do not add a Prisma migration for a table maintained by another layer without planning the transition. Never reset a real user's database as a debugging shortcut.

Conversation, setting, file, RP-character, vision, and player queries must be scoped to the authenticated `userId`. Chat memory has mode and optional RP-character dimensions. Preserve these in reads, writes, and deletes. Legacy shared memories exist and should not silently cross into isolated modes.

### Settings

`interface/settings.ts` defines the settings shape. `components/chat/types.ts` has browser defaults and normalization. `components/chat/SettingsModal.tsx` edits settings. `app/api/settings/route.ts` authenticates and calls `lib/setting/settings.ts`, which sanitizes values and splits persisted settings between Prisma's `Settings` model and the raw-SQL `VoiceSettings` table.

When adding a setting, update all relevant layers: interface type, browser default/normalization, settings UI, server sanitization, persistence read/write, and the feature that consumes it. Do not send provider keys to unauthenticated routes or log them.

### User files and generated output

- `lib/files/user-input.ts` writes uploads under `data/input/<userId>/`; `/api/files` validates ownership for upload, read, and delete. Current limits are 10 files, 50 MB each, and 150 MB per batch.
- `lib/files/user-output.ts` maps skill output below `data/output/<userId>/<skillId>/`; `/api/skill-output` serves a checked relative path to the owner.
- `skills/manage-files` maintains per-user, per-conversation workspaces in skill output. `/api/workspace` exposes workspace trees and logs to that user and manages its optional Docker workspace container.
- Speech cache data is under a relative folder inside `data/`, partitioned by user. The video player's temporary byte cache uses the absolute directory configured in Settings and is outside `data/`; persistent downloads use a separate `downloads/` subfolder that survives cache cleanup and has its own remove controls.

`data/` contains private runtime state and is gitignored. Do not copy real user files, databases, logs, API keys, or environment values into source, examples, or issue reports.

## 4. Feature map and debugging paths

| Feature / symptom | Start here | Follow through |
| --- | --- | --- |
| Login, redirect, session expiry | `components/auth/LoginForm.tsx`, `app/api/auth/*` | `lib/auth/password.ts`, `jwt.ts`, `session.ts`, `proxy.ts`, Prisma `User` |
| Chat history missing or wrong mode | `ChatWorkspace.tsx`, `components/chat/ai.ts` | `app/api/chat/route.ts` GET/POST, then `lib/ai/memory.ts` user/mode/RP-scoped queries |
| Model error, no answer, retry delay | `components/chat/ai.ts` | chat route error mapping, `lib/ai/brain.ts`, `lib/ai/provider-retry.ts`, account settings |
| A tool was not selected or called | `lib/ai/decision.ts`, `lib/ai/brain.ts` | current mode prompt, skill registry, tool schema, tool execution result |
| Skill missing, Python error, no artifact | `/skills`, `components/chat/SkillPlayground.tsx` | `lib/ai/skills/index.ts`, `skills/<id>/skill.md`, optional `skill.py`, `skills/bridge.py`, then artifact renderer |
| Search or image result issue | `app/api/search/route.ts`, `app/api/vision/search/route.ts` | `lib/ai/search.ts`, `lib/ai/vision/query*.ts`, provider adapters, ranking/validation, `vision/store.ts`, gallery UI |
| Uploaded file unavailable | `ChatInput.tsx`, upload state in `ChatWorkspace.tsx` | `/api/files`, `lib/files/user-input.ts`, manage-files tool and session workspace |
| Download or generated file unavailable | `SkillArtifacts.tsx` | `/api/skill-output`, `lib/files/user-output.ts`, skill output directory and safe relative path checks |
| PC browse/stream/command issue | `PcExplorerModal.tsx` | `/api/pc`, `/api/pc/stream`, `/api/pc/exec`, `lib/pc-bridge.ts`, user settings, permission event and response route |
| Approval card never continues | `PermissionCard.tsx` | `lib/ai/permissions.ts`, `/api/permissions/respond`, active chat request/stream in `ChatWorkspace.tsx` |
| Chess state or illegal move | `ChessRoom.tsx`, `ChessBoard.tsx` | `/api/chat` chess action branch, `components/chess/chess.ts`, `lib/ai/chess-engine.ts`, Stockfish path |
| Speech/transcription failure | `components/chat/speech.ts`, `VoiceCall.tsx` | `/api/audio/speech`, `/api/audio/transcriptions`, settings, provider endpoint/key |
| Video resolution/cache/playback | `LocalPlayer.tsx` | `skills/player/skill.py`, `skills/player/server.py`, `/api/player/*`, `playerStoragePath`, `yt-dlp` and JS runtime |
| RP character or continuity issue | `app/rp/page.tsx`, RP selector in `ChatWorkspace.tsx` | `/api/rp/*`, `memory.ts` character-scoped records, RP mode prompt |
| Type or framework/build error | Relevant component/route | `interface/` contracts, installed Next guide, `next.config.ts`, then package scripts |

Useful file groups:

| Area | Main locations |
| --- | --- |
| App routes and handlers | `app/` |
| Browser chat and settings | `components/chat/` |
| Shared browser/server contracts | `interface/` |
| Chat orchestration, search, decision, retries | `lib/ai/brain.ts`, `lib/ai/search.ts`, `lib/ai/decision.ts`, `lib/ai/provider-retry.ts` |
| Vision pipeline | `lib/ai/vision/` |
| Authentication and persistence | `lib/auth/`, `lib/db.ts`, `lib/setting/settings.ts`, `lib/ai/memory.ts` |
| Skills and bridge protocol | `skills/`, `lib/ai/skills/index.ts` |
| Runtime and container | `Dione.sh`, `Dockerfile`, `docker-entrypoint.sh`, `.dockerignore` |

## 5. HTTP API map

All handlers are under `app/api/`. Protected routes should authenticate with `getSessionUser()` before touching user data. Keep ownership in storage queries, not just in UI checks.

| Route | Responsibility |
| --- | --- |
| `/api/auth/register`, `/login`, `/logout`, `/me` | Create account, issue/clear auth cookie, report current user |
| `/api/chat` | List conversations, stream chat/tool turns, and process chess actions |
| `/api/settings` | Read and save current account settings |
| `/api/search` | Web and image search endpoint used by the browser |
| `/api/vision/search`, `/history`, `/feedback` | Vision search, history, saved images, and feedback |
| `/api/audio/speech`, `/transcriptions` | TTS and audio transcription provider requests |
| `/api/files`, `/api/skill-output`, `/api/image-proxy` | Private user files, skill output, and validated image proxy |
| `/api/skills/preview`, `/interaction`, `/image-create` | Skill Lab execution, interactive skill answers, image generation |
| `/api/pc`, `/pc/stream`, `/pc/exec`, `/permissions/respond` | Allowed host-folder browsing, range media, command execution, approval response |
| `/api/rp/characters`, `/rp/settings` | RP character library and RP model settings |
| `/api/player/progress`, `/player/reopen` | Persist playback progress and reopen a saved player source |
| `/api/workspace` | Per-user manage-files workspace metadata, logs, and container lifecycle |

## 6. Skills and streamed artifacts

`lib/ai/skills/index.ts` scans `skills/<skill-id>/skill.md` and optional `skill.py`. Skill metadata and function contracts are documented in [skills/README.md](skills/README.md). The bridge executes Python modules as local server-side code with time/output limits; these limits do not make arbitrary skill code safe. Review skills as executable code and add only dependencies the project needs.

Progress and GUI artifacts travel through the skill bridge's event protocol, separately from the function's JSON-compatible result. To add or change an artifact, update:

1. `interface/chat.ts` artifact/event types.
2. Python helper in `skills/gui.py` if skills need to emit it.
3. Validation/normalization in `lib/ai/skills/index.ts`.
4. Stream parsing/state in `components/chat/ai.ts` and `ChatWorkspace.tsx`.
5. Rendering in the appropriate component under `components/chat/`.
6. Persistence/reload behavior if the artifact should survive page reloads.

Use Skill Lab at `/skills` to validate a documented executable function and inspect emitted artifacts without spending a model call. Do not print debug lines to Python stdout; stdout is part of the bridge protocol.

## 7. Change recipes

### Add or change a chat setting

Update `interface/settings.ts`, `components/chat/types.ts` defaults and normalizer, `SettingsModal.tsx`, `lib/setting/settings.ts` sanitizer and persistence, then the consuming server/client feature. Check whether the value belongs in the Prisma `Settings` model or the JSON-backed `VoiceSettings` record; they are not the same persistence path.

### Add a mode or mode behavior

Update `ChatMode` and `ModeOption` contracts, `CHAT_MODES`, mode selector/workspace flows, `lib/ai/workplace/modes/<mode>.md`, memory/context behavior, and any chess-specific or RP-specific route handling. Keep mode validation in server code aligned with the shared type. Do not assume a prompt mode is an authorization boundary.

### Add or change a tool

Trace capability selection in `lib/ai/decision.ts` and tool declarations/execution in `lib/ai/brain.ts`. Preserve a stable argument/result schema, ownership checks, streamed activity events, cancellation, and errors. Add the UI side when the tool emits a new artifact.

### Add a Python skill

Follow `skills/README.md`: create `skills/<id>/skill.md`, add an optional `skill.py`, document each callable function to match its Python signature, and emit artifacts through `skills/gui.py`. Check if required packages belong in `requirements.txt`. Test it through Skill Lab when verification is requested.

### Change persistence

Find the table owner first: Prisma schema/migrations, `VoiceSettings` raw SQL, `lib/ai/memory.ts`, or `lib/ai/vision/store.ts`. Preserve existing data, user scoping, migration compatibility, and any FTS triggers/indexes. Runtime-created tables still need a safe upgrade path for old databases.

### Change a streamed event

Update `interface/chat.ts`, server event producer, `components/chat/ai.ts` parser, workspace message state, and renderer. Consider cancellation, reconnect/reload behavior, and what the event should persist in SQLite.

## 8. Setup, operations, and local state

The package scripts are `npm run dev`, `npm run build`, `npm run start`, and `npm run lint`. Use these directly when you only need the local app. `npm run start` expects an existing production build.

`Dione.sh` provides `dev`, `build`, `prod`, `status`, `logs`, and systemd service commands. The app runs locally without `cloudflared`; add `--tunnel` to `dev`, `prod`, or a service installation to enable the optional public Quick Tunnel. Both development and production choose a free port beginning with `HINA_PORT`, then `PORT`, then `3000`, unless `--port` is supplied. The launcher creates a strong `AUTH_SECRET` in `.env` if neither a valid `AUTH_SECRET` nor `JWT_SECRET` is present. `prod` builds automatically when `.next/BUILD_ID` is missing. Runtime logs and optional tunnel state are written to `.dione-run/`.

Install a user service with `./Dione.sh service install` or a system service with `sudo ./Dione.sh service install --scope system --user <account>`. The production build must exist before service installation; run `./Dione.sh build` as the account that will run Dione. Service actions accept `--scope user|system`: `start`, `stop`, `restart`, `status`, `logs`, and `uninstall`. User services run under the current login manager; enable systemd lingering if they need to run without a login session. System services bind to localhost and run under the selected account.

For direct local development:

```bash
npm ci
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
mkdir -p data
npx prisma generate --schema prisma/schema.prisma
npx prisma migrate deploy --schema prisma/schema.prisma
npm run dev
```

The production Docker entrypoint deploys Prisma migrations before starting Next when the database or migration marker requires it. The image runs as the `node` user; persist `/app/data` and supply a strong `AUTH_SECRET` or `JWT_SECRET`. The image does not include a host home-directory mount. The manage-files feature may separately use Docker and `/api/workspace` for its per-conversation workspace container.

Useful environment values:

| Variable | Use |
| --- | --- |
| `AUTH_SECRET`, `JWT_SECRET` | Sign and verify auth JWTs; use a strong secret outside local-only use |
| `HINA_PORT` | Preferred first port for `Dione.sh dev`; the launcher finds a free port from there |
| `STOCKFISH_PATH` | Optional Stockfish executable path |
| `PYTHON_EXECUTABLE` | Optional Python executable override for skill bridge |
| `HINA_VISION_DB_PATH` | Optional separate path for the vision SQLite store |

Provider API keys are normally configured per account in Settings, not as shared environment values. `.env`, `data/`, `.dione-run/`, `node_modules/`, `.next/`, `.venv/`, and logs are local/runtime state and must stay out of commits.

## 9. Debugging and verification workflow

1. Reproduce the reported behavior and identify the exact route, component, or skill involved.
2. Follow the request across its adjacent boundaries using the maps above. Check the actual payload/event and server response before changing code.
3. Check the relevant account settings, persisted row or runtime file, user ID, mode, and RP character scope.
4. Make the smallest complete fix at the responsible layer and update its contract and dependent renderer/persistence path.
5. Inspect the diff for unrelated edits, secrets, generated state, and changes to shared data behavior.
6. Use a focused validation that matches the change when verification is requested. Do not add or run tests unless the user asks.

Useful checks, when requested:

```bash
npm run lint
npx tsc --noEmit
npm run build
```

There is a focused vision test at `tests/vision/vision.test.ts`, but no test script is declared in `package.json`. Avoid invoking a test framework or adding tests unless requested.

## 10. Framework and repository instructions

This project pins Next.js 16.5.1. Before a Next.js-specific code change, read the relevant guide in `node_modules/next/dist/docs/` and follow its installed version's conventions. Preserve the Next-generated instruction and feedback blocks in `AGENTS.md`; `next dev` may restore them. Check `AGENTS.md` before implementation work.

The project is licensed under MIT. See [LICENSE](LICENSE).
