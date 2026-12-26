#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$ROOT_DIR/Dione.sh"
RUN_DIR="$ROOT_DIR/.dione-run"
SERVICE_NAME="Dione.service"
MODE="${1:-help}"
shift || true

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_CYAN=$'\033[36m'
  C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_RED=$'\033[31m'
else
  C_RESET=""; C_BOLD=""; C_CYAN=""; C_GREEN=""; C_YELLOW=""; C_RED=""
fi

ok()   { printf '%s✓%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
info() { printf '· %s\n' "$*"; }
warn() { printf '%s!%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
die()  { printf '%s✗ ERROR:%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Dione.sh — run and manage Dione

Usage:
  ./Dione.sh <command> [options]

App commands:
  dev [--host HOST] [--port PORT] [--tunnel]
      Run the development server. Defaults to http://127.0.0.1:3000.
  prod [--host HOST] [--port PORT] [--tunnel] [--no-build]
      Run the production server; builds first when no build exists.
  build
      Create a production build.
  status
      Show local service status and the last managed tunnel URL, if any.
  logs [--follow]
      Show the latest Dione app log (used by service mode).

System service commands (Linux with systemd):
  service install [--scope user|system] [--user USER] [--port PORT] [--tunnel]
  service uninstall [--scope user|system]
  service start|stop|restart|status|logs [--scope user|system]

Options:
  --scope user     Install for the current login (default; no sudo required).
  --scope system   Install at boot for a Linux account; run install/uninstall with sudo.
  --user USER      Account for a system service (defaults to SUDO_USER/current user).
  --host HOST      Bind address. Use 0.0.0.0 only when LAN access is intended.
  --port PORT      Listening port. Defaults to 3000; dev picks a nearby free port.
  --tunnel         Also start a public Cloudflare Quick Tunnel (requires cloudflared).
  --no-build       For prod, fail if a production build does not already exist.
  -h, --help       Show this help.

Examples:
  ./Dione.sh dev
  ./Dione.sh dev --port 3010
  ./Dione.sh prod
  ./Dione.sh prod --tunnel
  ./Dione.sh build
  ./Dione.sh service install
  ./Dione.sh service install --scope system --user dione
  ./Dione.sh service status
  ./Dione.sh service logs --scope system

Stop a foreground app with Ctrl+C. The tunnel is off unless --tunnel is given.
USAGE
}

require_systemd() {
  command -v systemctl >/dev/null 2>&1 || die "systemctl is required for service commands."
}

ensure_auth_secret() {
  command -v python3 >/dev/null 2>&1 || die "Python 3 is required to create a local auth secret."
  python3 - "$ROOT_DIR/.env" <<'PY'
import pathlib, re, secrets, sys

path = pathlib.Path(sys.argv[1])
text = path.read_text(encoding="utf-8") if path.exists() else ""
def value(name):
    match = re.search(rf'^(?:export\s+)?{name}=([^\r\n]*)$', text, re.M)
    return match.group(1).strip().strip('"').strip("'") if match else ""

placeholder = "hina-local-dev-jwt-secret-change-in-env"
if any(len(value(key)) >= 32 and value(key) != placeholder for key in ("AUTH_SECRET", "JWT_SECRET")):
    raise SystemExit(0)

secret = secrets.token_hex(32)
if re.search(r'^(?:export\s+)?AUTH_SECRET=.*$', text, re.M):
    text = re.sub(r'^(?:export\s+)?AUTH_SECRET=.*$', f'AUTH_SECRET={secret}', text, flags=re.M)
else:
    text = text.rstrip() + ("\n" if text.strip() else "") + f"AUTH_SECRET={secret}\n"
path.write_text(text, encoding="utf-8")
print("generated")
PY
}

choose_port() {
  local requested="$1"
  if [[ -n "$requested" ]]; then
    [[ "$requested" =~ ^[0-9]+$ ]] && (( requested > 0 && requested < 65536 )) || die "Port must be an integer from 1 to 65535."
    printf '%s' "$requested"
    return
  fi
  python3 - "${HINA_PORT:-${PORT:-3000}}" <<'PY'
import socket, sys
start = int(sys.argv[1])
for port in range(start, min(start + 200, 65536)):
    with socket.socket() as sock:
        try: sock.bind(("127.0.0.1", port))
        except OSError: continue
        print(port)
        break
PY
}

start_app() {
  local mode="$1" host="$2" requested_port="$3" tunnel="$4" no_build="$5"
  command -v node >/dev/null 2>&1 || die "Node.js is required."
  command -v npm >/dev/null 2>&1 || die "npm is required."
  [[ -f "$ROOT_DIR/package.json" ]] || die "Dione.sh must be in the Dione project root."
  if [[ "$mode" == "prod" && ! -f "$ROOT_DIR/.next/BUILD_ID" ]]; then
    if [[ "$no_build" == "yes" ]]; then die "No production build found. Run './Dione.sh build' first."; fi
    info "No production build found; building Dione now."
    (cd "$ROOT_DIR" && npm run build) || die "Production build failed."
  fi
  if [[ "$tunnel" == "yes" ]]; then command -v cloudflared >/dev/null 2>&1 || die "Install cloudflared or omit --tunnel."; fi
  command -v python3 >/dev/null 2>&1 || die "Python 3 is required for port selection and local auth setup."
  mkdir -p "$RUN_DIR"
  local generated port app_pid="" tunnel_pid="" tunnel_url=""
  generated="$(ensure_auth_secret)" || die "Could not prepare .env auth secret."
  if [[ "$generated" == "generated" ]]; then info "Created a local AUTH_SECRET in .env."; fi
  port="$(choose_port "$requested_port")"
  [[ -n "$port" ]] || die "No available port found. Choose another with --port."
  export PORT="$port"
  export PYTHON_EXECUTABLE="${PYTHON_EXECUTABLE:-$([[ -x "$ROOT_DIR/.venv/bin/python" ]] && printf '%s' "$ROOT_DIR/.venv/bin/python" || command -v python3)}"
  local app_log="$RUN_DIR/app.log" tunnel_log="$RUN_DIR/tunnel.log" url_file="$RUN_DIR/tunnel.url"
  : > "$app_log"
  : > "$tunnel_log"
  rm -f "$url_file" "$RUN_DIR/tunnel.pid"

  cleanup() {
    local code=$?
    trap - INT TERM EXIT
    [[ -z "$tunnel_pid" ]] || kill -TERM "$tunnel_pid" 2>/dev/null || true
    [[ -z "$app_pid" ]] || kill -TERM -- "-$app_pid" 2>/dev/null || kill -TERM "$app_pid" 2>/dev/null || true
    [[ -z "$tunnel_pid" ]] || wait "$tunnel_pid" 2>/dev/null || true
    [[ -z "$app_pid" ]] || wait "$app_pid" 2>/dev/null || true
    rm -f "$url_file" "$RUN_DIR/tunnel.pid"
    exit "$code"
  }
  trap cleanup INT TERM EXIT

  info "Starting Dione ($mode) at http://$host:$port"
  if [[ "$mode" == "prod" ]]; then
    setsid npm run start -- --hostname "$host" --port "$port" >>"$app_log" 2>&1 < /dev/null &
  else
    setsid npm run dev -- --hostname "$host" --port "$port" >>"$app_log" 2>&1 < /dev/null &
  fi
  app_pid=$!

  local ready=no
  for _ in {1..90}; do
    if ! kill -0 "$app_pid" 2>/dev/null; then tail -n 40 "$app_log" >&2 || true; die "Dione stopped during startup. See $app_log"; fi
    if python3 - "$host" "$port" <<'PY' >/dev/null 2>&1
import sys, urllib.request, urllib.error
try: urllib.request.urlopen(f"http://{sys.argv[1]}:{sys.argv[2]}", timeout=1.5)
except urllib.error.HTTPError: pass
PY
    then ready=yes; break; fi
    sleep 1
  done
  [[ "$ready" == yes ]] || { tail -n 40 "$app_log" >&2 || true; die "Dione did not start within 90 seconds."; }
  ok "Dione is ready at ${C_CYAN}http://$host:$port${C_RESET}"

  if [[ "$tunnel" == yes ]]; then
    cloudflared tunnel --url "http://127.0.0.1:$port" --no-autoupdate >>"$tunnel_log" 2>&1 &
    tunnel_pid=$!
    printf '%s\n' "$tunnel_pid" > "$RUN_DIR/tunnel.pid"
    for _ in {1..60}; do
      tunnel_url="$(grep -Eo 'https://[A-Za-z0-9.-]+\.trycloudflare\.com' "$tunnel_log" | tail -n 1 || true)"
      [[ -z "$tunnel_url" ]] || break
      kill -0 "$tunnel_pid" 2>/dev/null || { tail -n 40 "$tunnel_log" >&2 || true; die "Cloudflare Tunnel exited during startup."; }
      sleep 0.5
    done
    [[ -n "$tunnel_url" ]] || die "Timed out waiting for the tunnel URL. See $tunnel_log"
    printf '%s\n' "$tunnel_url" > "$url_file"
    ok "Public tunnel: ${C_CYAN}${C_BOLD}$tunnel_url${C_RESET}"
  fi

  info "App log: $app_log"
  [[ "$tunnel" != yes ]] || info "Tunnel log: $tunnel_log"
  if [[ "$tunnel" == yes ]]; then info "Press Ctrl+C to stop Dione and the tunnel."; else info "Press Ctrl+C to stop Dione."; fi
  while kill -0 "$app_pid" 2>/dev/null; do
    if [[ -n "$tunnel_pid" ]] && ! kill -0 "$tunnel_pid" 2>/dev/null; then die "Cloudflare Tunnel stopped. See $tunnel_log"; fi
    sleep 2
  done
  tail -n 30 "$app_log" >&2 || true
  die "Dione stopped unexpectedly."
}

parse_run_options() {
  RUN_HOST="127.0.0.1"; RUN_PORT=""; RUN_TUNNEL="no"; RUN_NO_BUILD="no"
  while (($#)); do
    case "$1" in
      --host) (($# >= 2)) || die "--host needs a value."; RUN_HOST="$2"; shift 2 ;;
      --port) (($# >= 2)) || die "--port needs a value."; RUN_PORT="$2"; shift 2 ;;
      --tunnel) RUN_TUNNEL="yes"; shift ;;
      --no-build) RUN_NO_BUILD="yes"; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "Unknown option: $1 (run './Dione.sh help')." ;;
    esac
  done
}

service_scope="user"; service_user=""; service_port="3000"; service_tunnel="no"
parse_service_options() {
  while (($#)); do
    case "$1" in
      --scope) (($# >= 2)) || die "--scope needs user or system."; service_scope="$2"; shift 2 ;;
      --user) (($# >= 2)) || die "--user needs an account name."; service_user="$2"; shift 2 ;;
      --port) (($# >= 2)) || die "--port needs a value."; service_port="$2"; shift 2 ;;
      --tunnel) service_tunnel="yes"; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "Unknown service option: $1 (run './Dione.sh help')." ;;
    esac
  done
  [[ "$service_scope" == user || "$service_scope" == system ]] || die "Service scope must be user or system."
}

service_manager() {
  if [[ "$service_scope" == user ]]; then printf 'systemctl --user'; else printf 'systemctl'; fi
}

install_service() {
  require_systemd
  local unit_dir unit_file account home_dir tunnel_arg path_value user_line node_bin
  if [[ "$service_scope" == system ]]; then
    [[ "$EUID" -eq 0 ]] || die "Install a system service with sudo: sudo ./Dione.sh service install --scope system."
    account="${service_user:-${SUDO_USER:-root}}"
    id "$account" >/dev/null 2>&1 || die "Unknown system service user: $account"
    home_dir="$(getent passwd "$account" | cut -d: -f6)"
    unit_dir="/etc/systemd/system"
  else
    account="$(id -un)"; home_dir="$HOME"; unit_dir="$HOME/.config/systemd/user"
  fi
  [[ -f "$ROOT_DIR/.next/BUILD_ID" ]] || die "Run './Dione.sh build' as the service account before installing the service."
  mkdir -p "$unit_dir" "$RUN_DIR"
  unit_file="$unit_dir/$SERVICE_NAME"
  tunnel_arg=""
  [[ "$service_tunnel" != yes ]] || tunnel_arg=" --tunnel"
  if [[ "$service_scope" == system ]]; then
    node_bin="$(runuser -u "$account" -- bash -lc 'command -v node' 2>/dev/null || true)"
  else
    node_bin="$(command -v node || true)"
  fi
  path_value="$ROOT_DIR/.venv/bin:/usr/local/bin:/usr/bin:/bin"
  [[ -z "$node_bin" ]] || path_value="$(dirname "$node_bin"):$path_value"
  user_line=""
  if [[ "$service_scope" == system ]]; then user_line="User=$account"$'\n'"Group=$(id -gn "$account")"; fi
  cat > "$unit_file" <<UNIT
[Unit]
Description=Dione AI workspace
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$ROOT_DIR
Environment=PATH=$path_value
Environment=HOME=$home_dir
EnvironmentFile=-$ROOT_DIR/.env
$user_line
ExecStart=$SCRIPT serve --host 127.0.0.1 --port $service_port$tunnel_arg
Restart=on-failure
RestartSec=5
KillMode=control-group

[Install]
WantedBy=default.target
UNIT
  if [[ "$service_scope" == user ]]; then
    systemctl --user daemon-reload
    systemctl --user enable --now "$SERVICE_NAME"
  else
    chown root:root "$unit_file"; chmod 0644 "$unit_file"
    systemctl daemon-reload
    systemctl enable --now "$SERVICE_NAME"
  fi
  ok "Installed and started $SERVICE_NAME ($service_scope scope, user $account)."
}

service_command() {
  local action="${1:-}"; shift || true
  parse_service_options "$@"
  require_systemd
  local manager
  manager="$(service_manager)"
  case "$action" in
    install) install_service ;;
    uninstall)
      if [[ "$service_scope" == user ]]; then systemctl --user disable --now "$SERVICE_NAME" || true; rm -f "$HOME/.config/systemd/user/$SERVICE_NAME"; systemctl --user daemon-reload
      else [[ "$EUID" -eq 0 ]] || die "Uninstall a system service with sudo."; systemctl disable --now "$SERVICE_NAME" || true; rm -f "/etc/systemd/system/$SERVICE_NAME"; systemctl daemon-reload; fi
      ok "Removed $SERVICE_NAME ($service_scope scope)." ;;
    start|stop|restart|status) $manager "$action" "$SERVICE_NAME" ;;
    logs)
      $manager status "$SERVICE_NAME" --no-pager
      printf '\n'
      if [[ "$service_scope" == user ]]; then journalctl --user -u "$SERVICE_NAME" -n 80 --no-pager; else journalctl -u "$SERVICE_NAME" -n 80 --no-pager; fi
      if [[ -f "$RUN_DIR/app.log" ]]; then printf '\nDione app output:\n'; tail -n 100 "$RUN_DIR/app.log"; fi
      ;;
    *) die "Use service install|uninstall|start|stop|restart|status|logs." ;;
  esac
}

case "$MODE" in
  help|-h|--help) usage ;;
  build)
    (($# == 0)) || die "build takes no options."
    command -v npm >/dev/null 2>&1 || die "npm is required."
    (cd "$ROOT_DIR" && npm run build)
    [[ -f "$ROOT_DIR/.next/BUILD_ID" ]] || die "Build finished without creating .next/BUILD_ID."
    ok "Dione production build is ready." ;;
  dev|prod)
    parse_run_options "$@"
    start_app "$MODE" "$RUN_HOST" "$RUN_PORT" "$RUN_TUNNEL" "$RUN_NO_BUILD" ;;
  serve)
    parse_run_options "$@"
    start_app prod "$RUN_HOST" "$RUN_PORT" "$RUN_TUNNEL" no ;;
  service) service_command "$@" ;;
  status)
    if (($#)); then die "status takes no options; use 'service status --scope user|system' for a service."; fi
    if systemctl --user is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
      systemctl --user status "$SERVICE_NAME" --no-pager
    elif systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
      systemctl status "$SERVICE_NAME" --no-pager
    elif [[ -f "$RUN_DIR/tunnel.url" && -f "$RUN_DIR/tunnel.pid" ]] && kill -0 "$(cat "$RUN_DIR/tunnel.pid")" 2>/dev/null; then
      info "Dione tunnel URL: $(cat "$RUN_DIR/tunnel.url")"
    else
      info "No Dione systemd service or managed tunnel is active."
    fi ;;
  logs)
    [[ -f "$RUN_DIR/app.log" ]] || die "No app log exists yet. Start Dione first."
    if [[ "${1:-}" == --follow ]]; then tail -n 80 -f "$RUN_DIR/app.log"; else tail -n 100 "$RUN_DIR/app.log"; fi ;;
  *) usage >&2; die "Unknown command: $MODE" ;;
esac
