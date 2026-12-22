# Hina v6

Hina is a self-hosted AI chat workspace. Run it on your own machine or server, connect an OpenAI-compatible chat model, and use the same workspace for coding, role-play, live research, multi-step tasks, chess, files, search, voice, and media.

Hina does not include a model or provider account. You configure model endpoints and keys in **Settings**. The app stores accounts, settings, conversations, memories, vision history, and user files on the Hina host.

## What Hina can do

### Chat modes and memory

- **Coding** for coding, debugging, file work, and technical explanations.
- **Agentic** for multi-step requests, plans, tool use, and progress updates.
- **Live** for current information and source-backed answers using web search.
- **RP** for role-play and story writing with saved characters and character-scoped continuity.
- **Chess** for games on an interactive board. Stockfish is optional and provides engine moves when installed.

Conversations belong to the signed-in account. Memories are scoped by mode and, for role-play, by character. Cross-mode context can be requested for an individual message.

### Tools, files, and interactive results

- Chat can call built-in tools and Python skills for web search, image search, file operations, charts, media, and other tasks. Skills are discovered from `skills/`; the Skill Lab at `/skills` runs a skill function without making a model call.
- Attach files to chats. Hina stores uploads per user and can use the `manage-files` skill to inspect, edit, and export working copies. The skill may use Docker or Bubblewrap isolation depending on the host setup.
- Skills can send progress and render image, video, player, link, download, terminal, diff, chart, HTML preview, safe interactive form, and chess artifacts in chat.
- Export chat as Markdown. The workspace also includes search, a responsive sidebar, light/dark themes, and configurable typography.

### Vision, voice, and media

- Search images across configured providers and browse results in the Vision gallery. Save or reject results to tune future ranking. Image generation uses a separately configured provider.
- Use text-to-speech and audio transcription through configured compatible endpoints, or select browser speech output where available.
- Play supported video sources in chat. YouTube resolution uses `yt-dlp`; set an absolute local cache directory in Settings. YouTube Music and learning skills can search tracks, videos, or transcripts.

### Optional local PC bridge

Configure host folders in **Settings → Read-only host paths** to browse files and preview supported images, audio, video, PDFs, and text. Hina also has host-command tools with low, medium, and high risk classification and interactive approval for commands outside the read-only allowlist.

Host command approval is a user confirmation step, not an operating-system sandbox. Approved commands run on the Hina host with the app process's operating-system access. Only enable this feature on a machine and account you trust.

## Requirements

- Node.js 22 and npm (the production Docker image uses Node 22).
- Python 3 and pip for Python skills.
- `cloudflared` if you want to use `hina.sh`, which starts a public Cloudflare Quick Tunnel along with the app.
- Optional: Stockfish for chess engine play; `yt-dlp`'s supported JavaScript runtime (such as Deno) for some YouTube playback flows; Docker or Bubblewrap for stronger isolation of file-workspace tasks.

## Install and run locally

From the repository root:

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

Open <http://localhost:3000>, create an account, then set the chat provider endpoint, model, and API key in **Settings**. The Python environment must be active when running the app if you want Python skills to use the packages installed above.

To run a production build directly:

```bash
npm run build
npm run start
```

### Start Hina with a Cloudflare Quick Tunnel

`hina.sh` accepts `dev` or `prod`; it is not a setup or service-management command. It checks for Node, npm, Python, and `cloudflared`, creates a strong local `AUTH_SECRET` in `.env` when it cannot find one, chooses an available port starting at 3000 (or `HINA_PORT`), starts Hina, then starts the tunnel:

```bash
./hina.sh dev
# For a production build:
npm run build
./hina.sh prod
```

Stop both processes with Ctrl+C. A Quick Tunnel URL is public. Hina's sign-in still applies; share the URL only with people you intend to reach.

## Configure optional features

Open **Settings** after signing in to configure the chat model and optional providers. Chat, decision routing, RP, web search, image search/generation, speech, and transcription settings are separate. Provider credentials are stored server-side per account.

- **Authentication:** Set `AUTH_SECRET` or `JWT_SECRET` to at least 32 random characters for any shared or public deployment. Do not use the built-in local fallback for a shared deployment. The tunnel runner creates a secret in `.env` if missing; direct `npm run dev` does not.
- **Chess:** Install Stockfish and put it on `PATH`, or set `STOCKFISH_PATH` for the server process.
- **Video:** Set an absolute local cache directory in the Local video player settings. Install `yt-dlp` from `requirements.txt` and a JavaScript runtime supported by the installed `yt-dlp` release.
- **Host files:** Add only folders you intend Hina to browse. The app process must be able to read those folders.
- **Python skills:** Install `requirements.txt` into the Python environment used by the server. Skill modules execute on the server, so review code before adding it.

## Docker

The Dockerfile builds a production image and the entrypoint applies pending Prisma migrations to the app data volume before launch. Keep `/app/data` on a persistent volume:

```bash
docker build -t hina:local .
docker run --name hina -p 3000:3000 \
  -v hina-data:/app/data \
  -e AUTH_SECRET="replace-with-a-random-secret-of-32-characters-or-more" \
  hina:local
```

The container runs as an unprivileged user. It does not mount the host home directory or host folders by default; host file browsing therefore needs deliberate mounts and matching settings. Docker networking and mounted folders are controlled by whoever runs the container.

## Common commands

```bash
npm run dev       # development server
npm run build     # production build
npm run start     # serve the production build
npm run lint      # ESLint
npx tsc --noEmit  # TypeScript check
```

## Project documentation

- [project.md](project.md) explains architecture, persistence, request flows, debugging entry points, and safe change patterns.
- [AGENTS.md](AGENTS.md) contains repository instructions for coding agents.
- [skills/README.md](skills/README.md) explains how to add instruction-only and executable Python skills.

## License

Hina is licensed under the MIT License. See [LICENSE](LICENSE).
