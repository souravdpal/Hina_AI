# Hina

Hina is a self-hosted, mode-aware chat app built with Next.js. It supports streamed AI conversations, configurable model and search providers, Python skills, image search, voice, chess, and local file workflows. Chat accounts, settings, and conversation data are stored locally.

## Requirements

- Node.js compatible with Next.js 16
- npm
- Python 3 for executable skills
- Optional: Stockfish for chess and `requirements.txt` packages for Python skills

## Run locally

```bash
./hina.sh run
```

Open the address printed by the runner (usually <http://localhost:3000>). The SQLite database is stored at `data/app.db`; the `data/` directory contains local app data and is excluded from Git.

The first run installs Node packages, creates `.venv`, installs `requirements.txt`, generates the Prisma client, and applies pending migrations. Later runs check the required tools and Python packages, then reuse completed setup unless the dependency files change.

The runner prefers port `3000`. If that port is occupied or reserved, it selects an available port and prints the address. Set `HINA_PORT` to choose a different preferred port; the selected port is saved for tunnel routing.

## Configure

Sign in and open Settings to configure the chat model endpoint and credentials. Search and image-search providers can also be configured there or with the provider environment variables used by the server.

Set Hina's identity and voice in Settings → Hina Persona. It is stored with the signed-in account's local settings instead of a repository prompt file.

Set `JWT_SECRET` (or `AUTH_SECRET`) to a long, random value before exposing the app outside a local development environment. The current code includes a development fallback, so deployments must set a secret explicitly. Keep `.env` files, API keys, logs, and database files out of commits.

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
```

### Service mode

`./hina.sh service install` enables Hina for the current user's systemd session. Use `./hina.sh service status`, `./hina.sh service logs --follow`, `./hina.sh service stop`, `./hina.sh service start`, or `./hina.sh service remove` to manage it. To start user services at boot before login, enable systemd lingering for your account with `sudo loginctl enable-linger "$USER"`.

### Docker mode

Docker mode builds Hina into an image and runs it on a bridge network with outbound network access. The container root filesystem and mounted project source are read-only. The database and Next.js cache use writable Docker volumes, and `/tmp` is temporary memory storage. The host home directory, `.env`, and other host folders are not mounted. The app is published on `127.0.0.1` using the preferred port (3000 by default); if it is busy, the next available port is selected. Set `HINA_PORT`, `HINA_BIND`, or `HINA_DOCKER_MEMORY` to adjust these defaults.

Use `./hina.sh docker logs --follow` to inspect container output and `./hina.sh docker remove` to remove the container while keeping its data volumes. `./hina.sh docker up` rebuilds the image and replaces the managed container.

### Cloudflare Tunnel

Install `cloudflared`, set a strong `JWT_SECRET` or `AUTH_SECRET` (at least 32 characters), start Hina, then run `./hina.sh tunnel start`. The runner prints the Quick Tunnel URL; use `./hina.sh tunnel link` to retrieve the current URL later. In chat, ask Hina for its current tunnel link; the `tunnel-link` skill checks the live process and does not reuse stale URLs. Use `./hina.sh tunnel stop` to close it.

The Quick Tunnel URL is public. Hina's login still applies, but share the URL only with people you intend to reach the app.

## Project notes

- `project.md` is the codebase map and change guide.
- `skills/README.md` explains how to add Python and instruction-only skills.
- `AGENTS.md` contains repository-specific instructions.
- Local uploads, generated files, logs, and the SQLite database belong in ignored runtime paths, not commits.

## License

No license is currently specified. Ask the project owner before reusing or redistributing this code.
