#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_PATH="$ROOT_DIR/hina.sh"
RUN_DIR="$ROOT_DIR/.hina-run"
VENV_DIR="$ROOT_DIR/.venv"
PORT_FILE="$RUN_DIR/port"
PID_FILE="$RUN_DIR/hina.pid"
MODE_FILE="$RUN_DIR/hina.mode"
APP_LOG="$RUN_DIR/hina.log"
DEV_LOG="$RUN_DIR/dev.log"
PROD_LOG="$RUN_DIR/prod.log"
BUILD_LOG="$RUN_DIR/build.log"
INSTALL_LOG="$RUN_DIR/install.log"
PRISMA_LOG="$RUN_DIR/prisma.log"
TUNNEL_LOG="$RUN_DIR/tunnel.log"
TUNNEL_PID_FILE="$RUN_DIR/tunnel.pid"
TUNNEL_STATE_DIR="$RUN_DIR/tunnel-state"
TUNNEL_URL_FILE="$TUNNEL_STATE_DIR/tunnel.url"
TUNNEL_HEARTBEAT_FILE="$TUNNEL_STATE_DIR/heartbeat"
DOCKER_CONTAINER="hina-app"
DOCKER_IMAGE="hina:local"
DOCKER_NETWORK="hina-network"
DOCKER_DATA_VOLUME="hina-data"
DOCKER_CACHE_VOLUME="hina-next-cache"

mkdir -p "$RUN_DIR" "$TUNNEL_STATE_DIR"

timestamp() { date '+%Y-%m-%d %H:%M:%S'; }
say() { printf '[%s] %s\n' "$(timestamp)" "$*"; }
die() { say "ERROR: $*" >&2; exit 1; }

fingerprint() {
  python3 - "$@" <<'PY'
import hashlib
import pathlib
import sys

digest = hashlib.sha256()
for name in sys.argv[1:]:
    path = pathlib.Path(name)
    digest.update(str(path).encode())
    digest.update(b"\0")
    try:
        digest.update(path.read_bytes())
    except FileNotFoundError:
        digest.update(b"<missing>")
    digest.update(b"\0")
print(digest.hexdigest())
PY
}

check_requirements() {
  local missing=()
  for command in node npm python3 setsid; do
    command -v "$command" >/dev/null 2>&1 || missing+=("$command")
  done
  ((${#missing[@]} == 0)) || die "Missing required commands: ${missing[*]}. Install them, then retry."

  node -e 'const [a,b]=process.versions.node.split(".").map(Number); if (a < 20 || (a === 20 && b < 9)) process.exit(1)' \
    || die "Node.js 20.9 or newer is required (found $(node --version))."
  python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' \
    || die "Python 3.9 or newer is required (found $(python3 --version))."
  python3 -m venv --help >/dev/null 2>&1 || die "Python venv support is unavailable. Install the python3-venv package."
  python3 -m pip --version >/dev/null 2>&1 || die "Python pip is required. Install python3-pip."
  [[ -f "$ROOT_DIR/package.json" && -f "$ROOT_DIR/package-lock.json" ]] || die "Run hina.sh from a project checkout with package.json and package-lock.json."
  [[ -f "$ROOT_DIR/requirements.txt" ]] || die "requirements.txt is missing."
  say "Requirements check passed (Node $(node --version), Python $(python3 --version | awk '{print $2}'))."
}

select_available_port() {
  local preferred="${1:-${HINA_PORT:-${PORT:-3000}}}" address="${2:-0.0.0.0}"
  [[ "$preferred" =~ ^[0-9]+$ ]] && ((preferred >= 1 && preferred <= 65535)) \
    || die "The preferred port must be an integer from 1 to 65535 (got '$preferred')."
  python3 - "$preferred" "$address" <<'PY' || die "No available port found at or above $preferred. Set HINA_PORT to another starting port."
import socket
import sys

start = int(sys.argv[1])
address = sys.argv[2]
next_reserved = {
    1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53,
    69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115,
    117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512,
    513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587,
    601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
    5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
}
for port in range(start, min(start + 5000, 65536)):
    if port in next_reserved:
        continue
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind((address, port))
    except OSError:
        continue
    else:
        print(port)
        break
    finally:
        sock.close()
else:
    raise SystemExit(1)
PY
}

current_app_port() {
  local port="$(cat "$PORT_FILE" 2>/dev/null || true)" preferred="${HINA_PORT:-${PORT:-3000}}"
  if [[ "$port" =~ ^[0-9]+$ ]] && ((port >= 1 && port <= 65535)); then
    printf '%s\n' "$port"
  else
    [[ "$preferred" =~ ^[0-9]+$ ]] && ((preferred >= 1 && preferred <= 65535)) \
      || die "The preferred port must be an integer from 1 to 65535 (got '$preferred')."
    printf '%s\n' "$preferred"
  fi
}

run_logged() {
  local logfile="$1"
  shift
  mkdir -p "$(dirname -- "$logfile")"
  say "Running: $*"
  "$@" 2>&1 | tee -a "$logfile"
}

ensure_node_dependencies() {
  local expected actual
  expected="$(fingerprint "$ROOT_DIR/package.json" "$ROOT_DIR/package-lock.json")"
  actual="$(cat "$RUN_DIR/npm-dependencies.sha" 2>/dev/null || true)"
  if [[ "$expected" != "$actual" || ! -x "$ROOT_DIR/node_modules/.bin/next" || ! -x "$ROOT_DIR/node_modules/.bin/prisma" ]]; then
    say "Installing Node dependencies from package-lock.json (first run or dependency files changed)."
    (cd "$ROOT_DIR" && run_logged "$INSTALL_LOG" npm ci)
    printf '%s\n' "$expected" > "$RUN_DIR/npm-dependencies.sha"
  else
    say "Node dependencies are current."
  fi
}

requirements_imports_ok() {
  "$VENV_DIR/bin/python" - "$ROOT_DIR/requirements.txt" <<'PY' >/dev/null 2>&1
import importlib.metadata
import sys

import chess, ddgs, yt_dlp, ytmusicapi
from pip._vendor.packaging.requirements import Requirement

for raw_line in open(sys.argv[1], encoding="utf-8"):
    line = raw_line.split("#", 1)[0].strip()
    if not line or line.startswith(("-", "git+", "https:")):
        continue
    requirement = Requirement(line)
    if requirement.marker and not requirement.marker.evaluate():
        continue
    try:
        installed = importlib.metadata.version(requirement.name)
    except importlib.metadata.PackageNotFoundError:
        raise SystemExit(1)
    if requirement.specifier and not requirement.specifier.contains(installed, prereleases=True):
        raise SystemExit(1)
PY
}

ensure_python_dependencies() {
  local expected actual
  expected="$(fingerprint "$ROOT_DIR/requirements.txt")-$(python3 --version 2>&1)"
  actual="$(cat "$RUN_DIR/python-requirements.sha" 2>/dev/null || true)"
  if [[ ! -x "$VENV_DIR/bin/python" ]]; then
    say "Creating the project virtual environment at .venv."
    python3 -m venv "$VENV_DIR"
  fi

  if [[ "$expected" != "$actual" ]] || ! requirements_imports_ok; then
    say "Installing Python requirements (first run, changed requirements, or missing package)."
    run_logged "$INSTALL_LOG" "$VENV_DIR/bin/python" -m pip install --upgrade pip
    run_logged "$INSTALL_LOG" "$VENV_DIR/bin/python" -m pip install -r "$ROOT_DIR/requirements.txt"
    printf '%s\n' "$expected" > "$RUN_DIR/python-requirements.sha"
  else
    say "Python requirements are current."
  fi

  if ! "$VENV_DIR/bin/python" -m pip check >> "$INSTALL_LOG" 2>&1; then
    say "Python package consistency check failed; repairing the virtual environment."
    run_logged "$INSTALL_LOG" "$VENV_DIR/bin/python" -m pip install -r "$ROOT_DIR/requirements.txt"
    "$VENV_DIR/bin/python" -m pip check >> "$INSTALL_LOG" 2>&1 || die "Python requirements still conflict. See $INSTALL_LOG."
  fi
  export VIRTUAL_ENV="$VENV_DIR"
  export PYTHON_EXECUTABLE="$VENV_DIR/bin/python"
  export PATH="$VENV_DIR/bin:$PATH"
}

ensure_prisma_client() {
  local expected actual
  expected="$(fingerprint "$ROOT_DIR/package-lock.json" "$ROOT_DIR/prisma/schema.prisma" "$ROOT_DIR/prisma.config.json")"
  actual="$(cat "$RUN_DIR/prisma-client.sha" 2>/dev/null || true)"
  if [[ "$expected" != "$actual" || ! -d "$ROOT_DIR/node_modules/.prisma/client" ]]; then
    mkdir -p "$ROOT_DIR/data"
    say "Generating the Prisma client (first run or Prisma/dependency files changed)."
    (cd "$ROOT_DIR" && run_logged "$PRISMA_LOG" "$ROOT_DIR/node_modules/.bin/prisma" generate --schema prisma/schema.prisma)
    printf '%s\n' "$expected" > "$RUN_DIR/prisma-client.sha"
  else
    say "Prisma client is current."
  fi
}

apply_prisma_migrations() {
  local expected actual
  mkdir -p "$ROOT_DIR/data"
  local migration_files=()
  if [[ -d "$ROOT_DIR/prisma/migrations" ]]; then
    mapfile -t migration_files < <(find "$ROOT_DIR/prisma/migrations" -type f -name migration.sql -print | sort)
  fi
  expected="$(fingerprint "$ROOT_DIR/prisma/schema.prisma" "$ROOT_DIR/prisma/migrations/migration_lock.toml" "${migration_files[@]}")"
  actual="$(cat "$RUN_DIR/prisma-migrations.sha" 2>/dev/null || true)"
  if [[ "$expected" == "$actual" && -f "$ROOT_DIR/data/app.db" ]]; then
    say "Prisma migrations are current."
    return 0
  fi
  say "Checking and applying pending Prisma migrations."
  (cd "$ROOT_DIR" && run_logged "$PRISMA_LOG" "$ROOT_DIR/node_modules/.bin/prisma" migrate deploy --schema prisma/schema.prisma)
  printf '%s\n' "$expected" > "$RUN_DIR/prisma-migrations.sha"
}

setup_project() {
  check_requirements
  ensure_node_dependencies
  ensure_python_dependencies
  ensure_prisma_client
  apply_prisma_migrations
}

read_pid() { [[ -f "$PID_FILE" ]] && cat "$PID_FILE" || true; }

pid_is_our_service() {
  local pid="$1" arguments
  [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null || return 1
  [[ -r "/proc/$pid/cmdline" ]] || return 1
  arguments="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  [[ "$arguments" == *"$SCRIPT_PATH __serve "* ]]
}

service_status() {
  local pid
  pid="$(read_pid)"
  if [[ -n "$pid" ]] && pid_is_our_service "$pid"; then
    say "Hina is running in $(cat "$MODE_FILE" 2>/dev/null || printf 'unknown') mode at http://localhost:$(current_app_port) (PID $pid)."
    return 0
  fi
  rm -f "$PID_FILE" "$MODE_FILE"
  say "Hina is stopped."
}

start_service() {
  local mode="$1" pid preferred port
  check_requirements
  ensure_node_dependencies
  ensure_python_dependencies
  ensure_prisma_client
  apply_prisma_migrations

  if [[ "$mode" == "prod" && ! -f "$ROOT_DIR/.next/BUILD_ID" ]]; then
    die "No production build found. Run './hina.sh build' first."
  fi
  pid="$(read_pid)"
  if [[ -n "$pid" ]] && pid_is_our_service "$pid"; then
    die "Hina is already running in $(cat "$MODE_FILE" 2>/dev/null || printf 'unknown') mode (PID $pid). Use './hina.sh restart' or './hina.sh stop'."
  fi
  rm -f "$PID_FILE" "$MODE_FILE"
  preferred="${HINA_PORT:-${PORT:-3000}}"
  port="$(select_available_port "$preferred" 0.0.0.0)"
  printf '%s\n' "$port" > "$PORT_FILE"
  if [[ "$port" != "$preferred" ]]; then say "Port $preferred is occupied; using available port $port."; fi

  local logfile="$DEV_LOG"
  [[ "$mode" == "prod" ]] && logfile="$PROD_LOG"
  touch "$logfile"
  say "Starting Hina ($mode). Output: $logfile"
  setsid "$SCRIPT_PATH" __serve "$mode" "$port" >> "$logfile" 2>&1 < /dev/null &
  pid=$!
  printf '%s\n' "$pid" > "$PID_FILE"
  printf '%s\n' "$mode" > "$MODE_FILE"
  sleep 1
  if ! pid_is_our_service "$pid"; then
    rm -f "$PID_FILE" "$MODE_FILE"
    tail -n 50 "$logfile" >&2 || true
    die "Hina did not stay running. See $logfile."
  fi
  say "Hina started at http://localhost:$port (PID $pid). Use './hina.sh logs --follow' to watch output."
}

stop_service() {
  local pid i
  pid="$(read_pid)"
  if [[ -z "$pid" ]] || ! pid_is_our_service "$pid"; then
    rm -f "$PID_FILE" "$MODE_FILE"
    say "Hina is already stopped."
    return 0
  fi
  say "Stopping Hina and its child processes (PID $pid)."
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  for i in {1..30}; do
    pid_is_our_service "$pid" || break
    sleep 0.25
  done
  if pid_is_our_service "$pid"; then
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE" "$MODE_FILE"
  say "Hina stopped."
}

pid_is_our_tunnel() {
  local pid="$1" arguments
  [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null || return 1
  [[ -r "/proc/$pid/cmdline" ]] || return 1
  arguments="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  [[ "$arguments" == *"$SCRIPT_PATH __tunnel"* ]]
}

tunnel_link_value() {
  if [[ -f "$TUNNEL_URL_FILE" ]]; then
    cat "$TUNNEL_URL_FILE"
    return 0
  fi
  [[ -f "$TUNNEL_LOG" ]] || return 1
  grep -Eo 'https://[A-Za-z0-9.-]+\.trycloudflare\.com' "$TUNNEL_LOG" | tail -n 1 || true
}

tunnel_start() {
  local pid url i port
  command -v cloudflared >/dev/null 2>&1 || die "cloudflared is required. Install Cloudflare Tunnel (cloudflared), then retry."
  if ! node - "$ROOT_DIR" <<'NODE'
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.argv[2]);
const secret = process.env.JWT_SECRET || process.env.AUTH_SECRET || "";
process.exit(secret.length >= 32 && secret !== "hina-local-dev-jwt-secret-change-in-env" ? 0 : 1);
NODE
  then
    die "A public tunnel requires JWT_SECRET or AUTH_SECRET with at least 32 characters. Set it in .env or the environment, restart Hina, then retry."
  fi
  port="$(current_app_port)"
  pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && pid_is_our_tunnel "$pid"; then
    url="$(tunnel_link_value || true)"
    say "Cloudflare tunnel is already running."
    [[ -n "$url" ]] && printf '%s\n' "$url" || say "The link is still starting; run './hina.sh tunnel link' again shortly."
    return 0
  fi
  rm -f "$TUNNEL_PID_FILE" "$TUNNEL_URL_FILE" "$TUNNEL_HEARTBEAT_FILE"
  : > "$TUNNEL_LOG"
  say "Starting a Cloudflare Quick Tunnel to http://127.0.0.1:$port."
  setsid "$SCRIPT_PATH" __tunnel "$port" >> "$TUNNEL_LOG" 2>&1 < /dev/null &
  pid=$!
  printf '%s\n' "$pid" > "$TUNNEL_PID_FILE"
  for i in {1..40}; do
    if ! pid_is_our_tunnel "$pid"; then
      rm -f "$TUNNEL_PID_FILE" "$TUNNEL_URL_FILE" "$TUNNEL_HEARTBEAT_FILE"
      tail -n 50 "$TUNNEL_LOG" >&2 || true
      die "Cloudflare Tunnel stopped before it returned a link. See $TUNNEL_LOG."
    fi
    url="$(grep -Eo 'https://[A-Za-z0-9.-]+\.trycloudflare\.com' "$TUNNEL_LOG" | tail -n 1 || true)"
    if [[ -n "$url" ]]; then
      printf '%s\n' "$url" > "$TUNNEL_URL_FILE"
      chmod 0644 "$TUNNEL_URL_FILE"
      say "Cloudflare tunnel is running."
      printf '%s\n' "$url"
      return 0
    fi
    sleep 0.5
  done
  say "Tunnel is still starting. Watch './hina.sh tunnel logs' and request the URL with './hina.sh tunnel link'."
}

tunnel_stop() {
  local pid
  pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
  if [[ -z "$pid" ]] || ! pid_is_our_tunnel "$pid"; then
    rm -f "$TUNNEL_PID_FILE" "$TUNNEL_URL_FILE" "$TUNNEL_HEARTBEAT_FILE"
    say "Cloudflare tunnel is already stopped."
    return 0
  fi
  say "Stopping Cloudflare tunnel (PID $pid)."
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  for _ in {1..30}; do
    pid_is_our_tunnel "$pid" || break
    sleep 0.25
  done
  if pid_is_our_tunnel "$pid"; then kill -KILL -- "-$pid" 2>/dev/null || true; fi
  rm -f "$TUNNEL_PID_FILE" "$TUNNEL_URL_FILE" "$TUNNEL_HEARTBEAT_FILE"
  say "Cloudflare tunnel stopped."
}

tunnel_command() {
  local action="${1:-status}" pid url
  case "$action" in
    start) tunnel_start ;;
    stop) tunnel_stop ;;
    restart) tunnel_stop; tunnel_start ;;
    status)
      pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
      if [[ -n "$pid" ]] && pid_is_our_tunnel "$pid"; then say "Cloudflare tunnel is running (PID $pid)."; else rm -f "$TUNNEL_PID_FILE" "$TUNNEL_URL_FILE" "$TUNNEL_HEARTBEAT_FILE"; say "Cloudflare tunnel is stopped."; fi
      ;;
    link)
      pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
      [[ -n "$pid" ]] && pid_is_our_tunnel "$pid" || die "No Cloudflare tunnel is running. Start one with './hina.sh tunnel start'."
      url="$(tunnel_link_value || true)"
      [[ -n "$url" ]] || die "The tunnel is running but Cloudflare has not returned its link yet. Check './hina.sh tunnel logs'."
      printf '%s\n' "$url"
      ;;
    logs)
      [[ -f "$TUNNEL_LOG" ]] || die "No tunnel log exists yet."
      if [[ "${2:-}" == "--follow" ]]; then tail -n 100 -F "$TUNNEL_LOG"; else tail -n 100 "$TUNNEL_LOG"; fi
      ;;
    *) die "Usage: ./hina.sh tunnel {start|stop|restart|status|link|logs [--follow]}" ;;
  esac
}

systemd_user_unit() {
  printf '%s/systemd/user/hina.service' "${XDG_CONFIG_HOME:-$HOME/.config}"
}

systemd_quote() {
  local escaped="$1"
  escaped="${escaped//\\/\\\\}"
  escaped="${escaped//\"/\\\"}"
  printf '"%s"' "$escaped"
}

service_command() {
  local action="${1:-status}" unit_dir unit_file
  command -v systemctl >/dev/null 2>&1 || die "systemctl is required for user services."
  unit_file="$(systemd_user_unit)"
  unit_dir="$(dirname -- "$unit_file")"
  case "$action" in
    install)
      setup_project
      mkdir -p "$unit_dir"
      {
        cat <<'UNIT_HEAD'
[Unit]
Description=Hina local chat app
After=network-online.target

[Service]
Type=simple
UNIT_HEAD
        printf 'WorkingDirectory=%s\n' "$(systemd_quote "$ROOT_DIR")"
        printf 'Environment=%s\n' "$(systemd_quote "PATH=$VENV_DIR/bin:$PATH")"
        if [[ -n "${HINA_PORT:-}" ]]; then printf 'Environment=%s\n' "$(systemd_quote "HINA_PORT=$HINA_PORT")"; fi
        printf 'ExecStart=%s service-run\n' "$(systemd_quote "$SCRIPT_PATH")"
        cat <<'UNIT_TAIL'
Restart=on-failure
RestartSec=5
KillMode=control-group

[Install]
WantedBy=default.target
UNIT_TAIL
      } > "$unit_file"
      systemctl --user daemon-reload
      systemctl --user enable --now hina.service
      say "Hina user service installed and enabled. Use './hina.sh service status' to check it."
      say "It starts with your user session. For start-at-boot before login, enable lingering with: sudo loginctl enable-linger $USER"
      ;;
    remove|uninstall)
      systemctl --user disable --now hina.service 2>/dev/null || true
      rm -f "$unit_file"
      systemctl --user daemon-reload
      say "Hina user service removed. Local data was kept."
      ;;
    start) systemctl --user start hina.service ;;
    stop) systemctl --user stop hina.service ;;
    restart) systemctl --user restart hina.service ;;
    status) systemctl --user status hina.service --no-pager ;;
    logs)
      if [[ "${2:-}" == "--follow" ]]; then journalctl --user -u hina.service -n 100 --follow; else journalctl --user -u hina.service -n 100 --no-pager; fi
      ;;
    *) die "Usage: ./hina.sh service {install|remove|start|stop|restart|status|logs [--follow]}" ;;
  esac
}

docker_requirements() {
  command -v docker >/dev/null 2>&1 || die "Docker is required. Install Docker Engine or Docker Desktop, then retry."
  command -v python3 >/dev/null 2>&1 || die "Python 3 is required on the host to check port availability."
  docker info >/dev/null 2>&1 || die "Docker is installed but the daemon is unavailable or your user lacks permission to use it."
}

docker_container_exists() {
  docker container inspect "$DOCKER_CONTAINER" >/dev/null 2>&1
}

docker_require_managed_container() {
  docker_container_exists || die "Hina Docker container '$DOCKER_CONTAINER' does not exist. Run './hina.sh docker up'."
  local label
  label="$(docker container inspect --format '{{ index .Config.Labels "com.hina.managed" }}' "$DOCKER_CONTAINER" 2>/dev/null || true)"
  [[ "$label" == "hina.sh" ]] || die "Container '$DOCKER_CONTAINER' was not created by hina.sh; refusing to change it."
}

docker_ensure_labeled_resource() {
  local kind="$1" name="$2" label
  if docker "$kind" inspect "$name" >/dev/null 2>&1; then
    label="$(docker "$kind" inspect --format '{{ index .Labels "com.hina.managed" }}' "$name" 2>/dev/null || true)"
    [[ "$label" == "hina.sh" ]] || die "Docker $kind '$name' already exists and is not managed by hina.sh."
  else
    docker "$kind" create --label com.hina.managed=hina.sh "$name" >/dev/null
  fi
}

docker_build() {
  docker_requirements
  (cd "$ROOT_DIR" && docker build --tag "$DOCKER_IMAGE" --file Dockerfile .)
}

docker_up() {
  local port bind memory preferred container_exists=0
  docker_requirements
  docker_build
  bind="${HINA_BIND:-127.0.0.1}"
  memory="${HINA_DOCKER_MEMORY:-2g}"
  docker_ensure_labeled_resource network "$DOCKER_NETWORK"
  docker_ensure_labeled_resource volume "$DOCKER_DATA_VOLUME"
  docker_ensure_labeled_resource volume "$DOCKER_CACHE_VOLUME"
  docker_container_exists && container_exists=1
  if ((container_exists)); then docker_require_managed_container; docker rm --force "$DOCKER_CONTAINER" >/dev/null; fi
  preferred="${HINA_PORT:-${PORT:-3000}}"
  port="$(select_available_port "$preferred" "$bind")"
  printf '%s\n' "$port" > "$PORT_FILE"
  if [[ "$port" != "$preferred" ]]; then say "Port $preferred is occupied; using available port $port."; fi

  local args=(run --detach --name "$DOCKER_CONTAINER" --label com.hina.managed=hina.sh --restart unless-stopped
    --network "$DOCKER_NETWORK" --read-only --cap-drop ALL --security-opt no-new-privileges
    --pids-limit 256 --memory "$memory" --publish "$bind:$port:3000"
    --tmpfs /tmp:rw,noexec,nosuid,size=512m
    --mount "type=volume,source=$DOCKER_DATA_VOLUME,target=/app/data"
    --mount "type=volume,source=$DOCKER_CACHE_VOLUME,target=/app/.next/cache"
    --mount "type=bind,source=$TUNNEL_STATE_DIR,target=/app/.hina-run/tunnel-state,readonly")
  if [[ -f "$ROOT_DIR/.env" ]]; then args+=(--env-file "$ROOT_DIR/.env"); fi
  args+=(--env PORT=3000)

  local directory
  for directory in app components interface lib skills public prisma; do
    [[ -d "$ROOT_DIR/$directory" ]] || continue
    args+=(--mount "type=bind,source=$ROOT_DIR/$directory,target=/host-project/$directory,readonly")
  done
  local file
  for file in package.json README.md project.md requirements.txt next.config.ts tsconfig.json; do
    [[ -f "$ROOT_DIR/$file" ]] || continue
    args+=(--mount "type=bind,source=$ROOT_DIR/$file,target=/host-project/$file,readonly")
  done

  docker "${args[@]}" "$DOCKER_IMAGE" >/dev/null
  say "Docker container started as $DOCKER_CONTAINER on http://$bind:$port."
  say "Outbound network is enabled; project files are mounted read-only; database/cache use Docker volumes."
  say "Use './hina.sh docker logs --follow' to watch startup."
}

docker_command() {
  local action="${1:-up}"
  case "$action" in
    up|run) docker_up ;;
    build) docker_build ;;
    start) docker_requirements; docker_require_managed_container; docker start "$DOCKER_CONTAINER" ;;
    stop) docker_requirements; docker_require_managed_container; docker stop "$DOCKER_CONTAINER" ;;
    restart) docker_requirements; docker_require_managed_container; docker restart "$DOCKER_CONTAINER" ;;
    status)
      docker_requirements
      if docker_container_exists; then docker_require_managed_container; docker container inspect --format 'Hina Docker container: {{.State.Status}} (image {{.Config.Image}})' "$DOCKER_CONTAINER"; else say "Hina Docker container has not been created. Run './hina.sh docker up'."; fi
      ;;
    logs)
      docker_requirements
      docker_require_managed_container
      if [[ "${2:-}" == "--follow" ]]; then docker logs --follow --tail 100 "$DOCKER_CONTAINER"; else docker logs --tail 100 "$DOCKER_CONTAINER"; fi
      ;;
    remove)
      docker_requirements
      if docker_container_exists; then docker_require_managed_container; fi
      docker rm --force "$DOCKER_CONTAINER" 2>/dev/null || true
      say "Hina container removed; persistent Docker volumes were kept."
      ;;
    *) die "Usage: ./hina.sh docker {up|build|start|stop|restart|status|logs [--follow]|remove}" ;;
  esac
}

build_project() {
  setup_project
  say "Building the production app."
  (cd "$ROOT_DIR" && run_logged "$BUILD_LOG" npm run build)
  say "Production build complete. Start it with './hina.sh start' or './hina.sh prod'."
}

show_logs() {
  local target="${1:-app}" follow=0 logfile
  [[ "${2:-}" == "--follow" || "$target" == "--follow" ]] && follow=1
  [[ "$target" == "--follow" ]] && target="app"
  case "$target" in
    app)
      case "$(cat "$MODE_FILE" 2>/dev/null || true)" in
        prod) logfile="$PROD_LOG" ;;
        *) logfile="$DEV_LOG" ;;
      esac
      ;;
    dev) logfile="$DEV_LOG" ;;
    prod) logfile="$PROD_LOG" ;;
    build) logfile="$BUILD_LOG" ;;
    install) logfile="$INSTALL_LOG" ;;
    prisma) logfile="$PRISMA_LOG" ;;
    all)
      if ((follow)); then tail -n 100 -F "$RUN_DIR"/*.log; else tail -n 100 "$RUN_DIR"/*.log; fi
      return
      ;;
    *) die "Unknown log name '$target'. Choose app, dev, prod, build, install, prisma, or all." ;;
  esac
  [[ -f "$logfile" ]] || die "No log exists yet: $logfile"
  if ((follow)); then tail -n 100 -F "$logfile"; else tail -n 100 "$logfile"; fi
}

open_venv_shell() {
  ensure_python_dependencies
  local rcfile="$RUN_DIR/venv-shell.bashrc"
  {
    printf '[[ -f "$HOME/.bashrc" ]] && source "$HOME/.bashrc"\n'
    printf 'source %q\n' "$VENV_DIR/bin/activate"
    printf 'cd %q\n' "$ROOT_DIR"
    printf 'printf "Hina Python environment active: %%s\\n" "$VIRTUAL_ENV"\n'
  } > "$rcfile"
  exec bash --rcfile "$rcfile" -i
}

show_help() {
  cat <<'HELP'
Hina project runner

Usage: ./hina.sh <command>

Commands:
  run, dev       Check/install requirements, prepare Prisma, then run Next.js dev
  build          Prepare dependencies and build the production app
  lint           Prepare dependencies and run ESLint
  start          Run an existing production build
  prod           Build, then run the production app
  restart        Restart the development server
  stop           Stop the managed server and its child processes
  status         Show whether the managed server is running
  logs [name]    Show recent logs (app, dev, prod, build, install, prisma, all)
       --follow  Follow the selected log; default is app
  install        Check/install Node and Python dependencies and prepare Prisma
  check          Check system requirements and current dependency state
  prisma         Generate Prisma client and apply pending migrations
  venv           Create/check the project Python environment and requirements
  shell          Open an interactive shell with the project venv activated
  service ...    Install/remove/control the systemd user service
  docker ...     Build/run/stop the locked-down Docker container
  tunnel ...     Start/stop/check the Cloudflare tunnel and print its live link
  help           Show this help

Setup is cached by dependency-file fingerprints. System requirements and Python
package consistency are checked on every start. Pending Prisma migrations are
checked when the app starts. If the requested port is occupied or reserved,
the runner selects the next available port and saves it under .hina-run/.
Logs and PID state are stored under .hina-run/.

Service: ./hina.sh service install|remove|start|stop|restart|status|logs
Docker:  ./hina.sh docker up|build|start|stop|restart|status|logs|remove
Tunnel:  ./hina.sh tunnel start|stop|restart|status|link|logs
HELP
}

command="${1:-help}"
case "$command" in
  __serve)
    mode="${2:-dev}"
    port="${3:-3000}"
    [[ "$mode" == dev || "$mode" == prod ]] || exit 2
    cd "$ROOT_DIR"
    export VIRTUAL_ENV="$VENV_DIR" PYTHON_EXECUTABLE="$VENV_DIR/bin/python" PATH="$VENV_DIR/bin:$PATH" PORT="$port"
    if [[ "$mode" == prod ]]; then npm run start -- --port "$port"; else npm run dev -- --port "$port"; fi
    ;;
  __tunnel)
    port="${2:-$(current_app_port)}"
    cd "$ROOT_DIR"
    trap 'rm -f "$TUNNEL_URL_FILE" "$TUNNEL_HEARTBEAT_FILE"' EXIT
    trap 'exit 0' INT TERM
    cloudflared tunnel --url "http://127.0.0.1:$port" --no-autoupdate &
    tunnel_child=$!
    while kill -0 "$tunnel_child" 2>/dev/null; do
      touch "$TUNNEL_HEARTBEAT_FILE"
      sleep 5
    done
    wait "$tunnel_child"
    ;;
  service-run)
    setup_project
    cd "$ROOT_DIR"
    port="$(select_available_port "${HINA_PORT:-${PORT:-3000}}" 0.0.0.0)"
    printf '%s\n' "$port" > "$PORT_FILE"
    export VIRTUAL_ENV="$VENV_DIR" PYTHON_EXECUTABLE="$VENV_DIR/bin/python" PATH="$VENV_DIR/bin:$PATH" PORT="$port"
    exec npm run dev -- --port "$port"
    ;;
  run|dev) start_service dev ;;
  build) build_project ;;
  lint) setup_project; (cd "$ROOT_DIR" && run_logged "$BUILD_LOG" npm run lint) ;;
  start) start_service prod ;;
  prod) build_project; start_service prod ;;
  restart) stop_service; start_service dev ;;
  stop) stop_service ;;
  status) service_status ;;
  logs) show_logs "${2:-app}" "${3:-}" ;;
  service) service_command "${2:-status}" "${3:-}" ;;
  docker) docker_command "${2:-up}" "${3:-}" ;;
  tunnel) tunnel_command "${2:-status}" "${3:-}" ;;
  install) check_requirements; ensure_node_dependencies; ensure_python_dependencies; ensure_prisma_client; apply_prisma_migrations ;;
  check)
    check_requirements
    if [[ -x "$ROOT_DIR/node_modules/.bin/next" ]]; then say "Node dependencies appear installed."; else say "Node dependencies need installation (run './hina.sh install')."; fi
    if [[ -x "$VENV_DIR/bin/python" ]] && requirements_imports_ok; then say "Python requirements are importable in .venv."; else say "Python requirements need installation (run './hina.sh install')."; fi
    ;;
  prisma) check_requirements; ensure_node_dependencies; ensure_prisma_client; apply_prisma_migrations ;;
  venv) check_requirements; ensure_python_dependencies; say "Python venv is ready at $VENV_DIR." ;;
  shell) check_requirements; open_venv_shell ;;
  help|-h|--help) show_help ;;
  *) show_help >&2; die "Unknown command '$command'." ;;
esac
