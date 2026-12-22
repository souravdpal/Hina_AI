# Hina v6

Hina is a self-hosted, mode-aware chat app built with Next.js. It supports streamed AI conversations, configurable model and search providers, Python skills, Vision image galleries, local video playback, voice, chess, strict RP memory isolation, and a read-only + risk-gated local PC bridge. Chat accounts, settings, and conversation data are stored locally.

## What's new in v6

### Local PC Bridge & Inline Chat Gallery
- **My PC (Read-Only) Explorer**: Browse, preview, and search configured folders (`Settings → Read-only host paths`) directly from the header `•••` menu. Sensitive paths (`.ssh`, `.gnupg`, `.aws`, `.env`, keys, credentials) are blocked automatically.
- **Smart File Search**: Skips hidden dot-directories, prioritizes user media folders (`Downloads`, `Pictures`, `Videos`, `Desktop`, `Documents`), supports multi-word queries, and sorts media newest-first.
- **Inline Media Rendering**: Local images found by `search_pc_files` / `list_pc_files` render directly inside Hina's **VisionGallery** (hero view, horizontal thumbnail strip, lightbox), and videos render as inline playable cards streamed via `/api/pc/stream` with HTTP Range support.

### Risk-Based Host Command Approval (White / Yellow / Red)
Commands executed on the host PC through `run_pc_command` and `POST /api/pc/exec` are classified before execution and surfaced through Hina's interactive **PermissionCard**:
- **White (`low` — Read / Safe)**: Allowlisted inspection commands (`ls`, `find`, `grep`, `cat`, `head`, `tail`, `wc`, `du`, `df`, `uname`, `free`, `ps`, `pwd`, `whoami`, `date`, `file`, `stat`, `printenv`, read-only `git`) run immediately.
- **Yellow (`medium` — Caution / Modify)**: Commands that change files or desktop settings (e.g. `gsettings`, `feh`, `cp`, `mv`, `mkdir`) pause and show a yellow **Allow & run / Deny** card in chat with live exit code and stdout/stderr output once approved.
- **Red (`high` — High Risk / Destructive)**: Commands involving `rm`, `sudo`, `dd`, `kill`, `systemctl`, pipe-to-shell, or system-path writes display a red warning **Allow & run / Deny** card requiring explicit approval.
- Host desktop environment (`$XDG_CURRENT_DESKTOP`) is passed to the tool response so Hina can use concise one-line shell commands instead of long inline scripts.

### Vision, Video & Music
- **Hina Vision Galleries**: Obsidian-glass hero layout with a scrollable horizontal thumbnail strip, fuzzy anchor matching, wallpaper query support, streaming-safe tag parsing, and portal-based image lightboxes.
- **Local Video Player**: Upgraded HLS pipeline with 6-second segments, sliding-window `.ts` eviction, 64 KB HTTP Range passthrough on `/stream/`, and frame-accurate `libx264 -preset ultrafast -tune zerolatency` transcoding.
- **YouTube & Music**: Resilient decision-model fallback routing for video queries and a `TrackListCard` UI for music result lists (refresh suggestions, inline search, and stop controls).

### Memory Isolation & UI/UX
- **Strict Mode & RP Memory Isolation**: `long_term_memories` are scoped by `(user_id, mode, rp_character_id)` with `list_long_term_memory` and `delete_long_term_memory` support and cross-mode blocking in RP mode.
- **Obsidian / Frost Glass UI**: Collapsible `•••` header menu (Search, Voice call, Skill Lab, Characters, My PC, Export `.md`, Light/Dark mode, Settings), compact mobile-friendly mode selector, RP Quick Bar in chat input, custom Font Settings panel, mobile `100dvh` polish, and Markdown chat export.

## Requirements

- Node.js compatible with Next.js 16
- npm
- Python 3 for executable skills
- Optional: `ffmpeg` for local video playback, Stockfish for chess, and `requirements.txt` packages for Python skills

## Run locally
```bash
./hina.sh run
```

Open the address printed by the runner (usually <http://localhost:3000>). The SQLite database is stored at `data/app.db`; the `data/` directory contains local app data and is excluded from Git.

The first run installs Node packages, creates `.venv`, installs `requirements.txt`, generates the Prisma client, and applies pending migrations. Later runs check the required tools and Python packages, then reuse completed setup unless the dependency files change.

The runner prefers port `3000`. If that port is occupied or reserved, it selects an available port and prints the address. Set `HINA_PORT` to choose a different preferred port; the selected port is saved for tunnel routing.

## Configure

Sign in and open **Settings** to configure:

* Chat model endpoint, credentials, and optional decision model.
* Search and image-search providers (or via server environment variables).
* **Hina Persona** (identity and voice stored per signed-in account).
* **Read-only host paths** for the Local PC Bridge (e.g. `~/Downloads`, `~/Pictures`, `~/Videos`).
* **Typography & Fonts** in the Font Settings panel.

Set `JWT_SECRET` (or `AUTH_SECRET`) to a long, random value (32+ characters; `hina.sh` / `hina-live.sh` support 64-char secrets) before exposing the app outside a local development environment. Keep `.env` files, API keys, logs, and database files out of commits.

Install Python skill dependencies into the Python environment used by the app:
```bash
python -m pip install -r requirements.txt
```

To use Stockfish, install it separately and ensure the executable is on `PATH`. If needed, set `STOCKFISH_PATH` when starting the app.

## Common commands
```bash
./hina.sh run               # setup and launch the development server
./hina.sh build             # build for production
./hina.sh start             # launch an existing production build
./hina.sh prod              # build and launch production
./hina.sh stop              # stop the managed server
./hina.sh status            # show server status
./hina.sh logs --follow     # follow the active server log
./hina.sh logs all          # show recent logs
./hina.sh shell             # open a shell with .venv activated
./hina.sh service install   # install and start a systemd user service
./hina.sh docker up         # build and run the isolated Docker container
./hina.sh tunnel start      # open a Cloudflare Quick Tunnel
./hina.sh tunnel link       # print the currently running tunnel URL
./hina.sh help              # list all commands
npm run lint                # lint the project
npx tsc --noEmit            # type-check the project
```

### Service mode

`./hina.sh service install` enables Hina for the current user's systemd session. Use `./hina.sh service status`, `./hina.sh service logs --follow`, `./hina.sh service stop`, `./hina.sh service start`, or `./hina.sh service remove` to manage it. To start user services at boot before login, enable systemd lingering for your account with `sudo loginctl enable-linger "$USER"`.

### Docker mode

Docker mode builds Hina into an image and runs it on a bridge network with outbound network access. The container root filesystem and mounted project source are read-only. The database and Next.js cache use writable Docker volumes, and `/tmp` is temporary memory storage. The host home directory, `.env`, and other host folders are not mounted. The app is published on `127.0.0.1` using the preferred port (3000 by default); if it is busy, the next available port is selected. Set `HINA_PORT`, `HINA_BIND`, or `HINA_DOCKER_MEMORY` to adjust these defaults.

Use `./hina.sh docker logs --follow` to inspect container output and `./hina.sh docker remove` to remove the container while keeping its data volumes. `./hina.sh docker up` rebuilds the image and replaces the managed container.

### Cloudflare Tunnel

Install `cloudflared`, set a strong `JWT_SECRET` or `AUTH_SECRET` (at least 32 characters), start Hina, then run `./hina.sh tunnel start` (or use `./hina-live.sh`). The runner prints the Quick Tunnel URL; use `./hina.sh tunnel link` to retrieve the current URL later. In chat, ask Hina for its current tunnel link; the `tunnel-link` skill checks the live process and does not reuse stale URLs. Use `./hina.sh tunnel stop` to close it.

The Quick Tunnel URL is public. Hina's login still applies, but share the URL only with people you intend to reach the app.

## Project notes

* `project.md` is the codebase map and change guide.
* `skills/README.md` explains how to add Python and instruction-only skills.
* `AGENTS.md` contains repository-specific instructions.
* Local uploads, generated files, logs, and the SQLite database belong in ignored runtime paths, not commits.

## License

No license is currently specified. Ask the project owner before reusing or redistributing this code.
