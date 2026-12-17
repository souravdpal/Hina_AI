# Hina project guide

This is a map for contributors working in the Hina repository. Source code is authoritative when it differs from this guide.

## Overview

Hina is a self-hosted chat app built with Next.js 16. The browser uses route handlers under `app/api/`; server code loads user settings, conversation context, persona and mode instructions, then calls an OpenAI-compatible model endpoint. The model can request tools, including Python skills, and the chat route streams assistant text and activity to the client. Authentication and user settings are managed by the app. SQLite is used for local persistence.

## Main request flow

1. `app/page.tsx` loads the chat workspace.
2. `components/chat/ChatWorkspace.tsx` owns conversations, modes, messages, and activity state.
3. `components/chat/ai.ts` sends requests and parses the streamed response.
4. `app/api/chat/route.ts` authenticates and validates chat requests, then coordinates model and tool work.
5. `lib/ai/brain.ts` builds context, invokes the configured model, executes requested tools, and returns tool results to the model loop.

Keep shared request and event contracts in `interface/` aligned with both the route handlers and chat components.

## Important areas

| Area | Location |
| --- | --- |
| Pages and API routes | `app/` |
| Chat UI and browser clients | `components/chat/` |
| Chess interface and rules | `components/chess/` |
| Model orchestration and tools | `lib/ai/brain.ts`, `lib/ai/` |
| Search and image search | `lib/ai/search.ts`, `lib/ai/vision/` |
| Conversation persistence and memory | `lib/ai/memory.ts` |
| Authentication | `lib/auth/`, `app/api/auth/` |
| Prisma client and schema | `lib/db.ts`, `prisma/schema.prisma` |
| User file handling | `lib/files/` |
| Local setup and process management | `hina.sh` |
| Container image and entrypoint | `Dockerfile`, `docker-entrypoint.sh`, `.dockerignore` |
| Shared TypeScript contracts | `interface/` |
| Account persona and mode prompts | Settings → Hina Persona; `lib/ai/workplace/modes/` |
| Skill bridge, helpers, and skill folders | `skills/` |
| Local Python dependencies | `requirements.txt` |

## Skills

Each skill lives in `skills/<skill-id>/`. `skill.md` contains metadata and model instructions. A skill may include `skill.py` for callable functions. The registry and Python bridge in `lib/ai/skills/` discover and execute documented functions; keep the Markdown function contracts in sync with Python signatures. Python skill code is trusted local code and should be reviewed before it is added.

Use `skills/gui.py` helpers for streamed progress and UI artifacts. Keep those events separate from the function's JSON-compatible return value, which is sent back to the model. See `skills/README.md` for supported helpers, the Skill Lab, execution limits, and local tool requirements.

## Data and credentials

- `data/` contains the SQLite database, user uploads, and generated outputs. It is local runtime data and must not be committed.
- Hina's shared persona is stored per account in Settings and in the local SQLite settings store. Mode-specific instructions remain in `lib/ai/workplace/modes/`.
- `hina.sh docker up` runs the app on a Docker bridge network with a read-only root filesystem and read-only mounts of selected project source folders. Only the SQLite database and Next.js cache are writable volumes; the host home directory and `.env` are not mounted.
- `hina.sh tunnel start` starts a Cloudflare Quick Tunnel. The `tunnel-link` skill reads the current process and URL so Hina can return the active link in chat.
- `hina.sh service install` installs a systemd user service for the current account.
- `.env*` files are local configuration. Commit only sanitized `.env.example` templates.
- Logs and Python bytecode are generated artifacts and should stay ignored.
- Set a strong `JWT_SECRET` or `AUTH_SECRET` for any deployment outside local development. `lib/auth/jwt.ts` currently has a built-in fallback for local use; do not rely on it for a shared or public deployment.
- Provider keys can be supplied through app settings or supported server environment variables. Do not put real credentials in source, docs, fixtures, or logs.

## Before changing code

- Read the repository `AGENTS.md` and the relevant source files.
- For Next.js-specific changes, consult the installed documentation under `node_modules/next/dist/docs/`; this project uses Next.js 16.5.1.
- Preserve authentication and user scoping when changing API routes or persistence.
- When changing a streamed event or skill artifact, update its shared type, server emission, client handling, and rendering together.
- Keep generated databases, uploads, exports, secrets, and logs out of Git.
- Do not add or run tests unless requested. Run the focused validation appropriate to a code change when asked to verify it.
