#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
MODE="${1:-dev}"
LEGACY_BUILD_ARGS=0
if [[ "$#" -eq 3 && "$1" == "npm" && "$2" == "run" && "$3" == "build" ]]; then
  MODE="build"
  LEGACY_BUILD_ARGS=1
fi
usage() {
  cat <<'USAGE'
Usage: ./hina.sh [command]

Commands:
  dev      Start Hina in development mode with a Cloudflare Quick Tunnel (default)
  build    Create a Next.js production build (also accepts: npm run build)
  prod     Start the production build with a Cloudflare Quick Tunnel
           Builds automatically when no production build is present
  help     Show this help
USAGE
}

case "$MODE" in
  help|-h|--help)
    usage
    exit 0
    ;;
  dev|prod|build) ;;
  *)
  usage >&2
  exit 1
  ;;
esac

[[ "$#" -le 1 || "$LEGACY_BUILD_ARGS" -eq 1 ]] || { usage >&2; exit 1; }

RUN_DIR="$ROOT_DIR/.hina-run"
VENV_DIR="$ROOT_DIR/.venv"
TUNNEL_LOG="$RUN_DIR/tunnel-live.log"
APP_LOG="$RUN_DIR/app-live.log"
TUNNEL_STATE_DIR="$RUN_DIR/tunnel-state"
TUNNEL_URL_FILE="$TUNNEL_STATE_DIR/tunnel.url"

# ============================================================================
# Colors (TTY-aware)
# ============================================================================
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m'; C_DIM=$'\033[2m'; C_BOLD=$'\033[1m'
  C_CYAN=$'\033[36m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'; C_VIOLET=$'\033[35m'
else
  C_RESET=""; C_DIM=""; C_BOLD=""; C_CYAN=""; C_GREEN=""; C_YELLOW=""; C_RED=""; C_VIOLET=""
fi

ok()   { printf '%s✓%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s!%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
info() { printf '%s·%s %s\n' "$C_DIM" "$C_RESET" "$*"; }
die()  { printf '%s✗ ERROR:%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*" >&2; exit 1; }

# ============================================================================
# Checks
# ============================================================================
command -v node >/dev/null 2>&1 || die "Node.js is required."
command -v npm >/dev/null 2>&1 || die "npm is required."
[[ -f "$ROOT_DIR/package.json" ]] || die "Place hina.sh inside your Hina_AI project root."

if [[ "$MODE" == "build" ]]; then
  cd "$ROOT_DIR"
  info "Building Hina for production..."
  npm run build
  [[ -f "$ROOT_DIR/.next/BUILD_ID" ]] || die "Build finished without creating .next/BUILD_ID."
  ok "Production build is ready. Start it with './hina.sh prod'."
  exit 0
fi

command -v python3 >/dev/null 2>&1 || die "python3 is required."
command -v cloudflared >/dev/null 2>&1 || die "cloudflared is required. Install Cloudflare Tunnel, then retry."
mkdir -p "$RUN_DIR" "$TUNNEL_STATE_DIR"

# ============================================================================
# 1. Guarantee valid >= 32-char AUTH_SECRET in .env (and clear stale shell env)
# ============================================================================
if [[ -n "${AUTH_SECRET:-}" && ${#AUTH_SECRET} -lt 32 ]]; then
  warn "Ignoring short AUTH_SECRET (${#AUTH_SECRET} chars) from shell env."
  unset AUTH_SECRET
fi
if [[ -n "${JWT_SECRET:-}" && ${#JWT_SECRET} -lt 32 ]]; then
  warn "Ignoring short JWT_SECRET (${#JWT_SECRET} chars) from shell env."
  unset JWT_SECRET
fi

python3 - "$ROOT_DIR/.env" <<'PY'
import pathlib, re, secrets, sys

PLACEHOLDER = "hina-local-dev-jwt-secret-change-in-env"
env_path = pathlib.Path(sys.argv[1])
text = env_path.read_text(encoding="utf-8") if env_path.exists() else ""

def get_val(name):
    m = re.search(rf'^(?:export\s+)?{name}=([^\r\n]*)$', text, re.M)
    return m.group(1).strip().strip('"').strip("'") if m else ""

jwt_v = get_val("JWT_SECRET")
auth_v = get_val("AUTH_SECRET")
if (len(jwt_v) >= 32 and jwt_v != PLACEHOLDER) or (len(auth_v) >= 32 and auth_v != PLACEHOLDER):
    raise SystemExit(0)

secret = secrets.token_hex(32)
if re.search(r'^AUTH_SECRET=.*$', text, re.M):
    text = re.sub(r'^AUTH_SECRET=.*$', f'AUTH_SECRET={secret}', text, flags=re.M)
else:
    text = (text.rstrip() + "\n" if text.strip() else "") + f"AUTH_SECRET={secret}\n"
env_path.write_text(text, encoding="utf-8")
print("GENERATED")
PY
SECRET_GEN=$?
if [[ "$SECRET_GEN" -eq 0 ]]; then
  ok "AUTH_SECRET verified in .env."
fi

# Export .env cleanly into this session
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

# Activate .venv if present
if [[ -x "$VENV_DIR/bin/python" ]]; then
  export VIRTUAL_ENV="$VENV_DIR"
  export PYTHON_EXECUTABLE="$VENV_DIR/bin/python"
  export PATH="$VENV_DIR/bin:$PATH"
fi

if [[ "$MODE" == "prod" && ! -f "$ROOT_DIR/.next/BUILD_ID" ]]; then
  info "No production build found; running 'npm run build'..."
  cd "$ROOT_DIR"
  npm run build || die "Production build failed. Fix the build errors, then retry './hina.sh prod'."
  [[ -f "$ROOT_DIR/.next/BUILD_ID" ]] || die "Build finished without creating .next/BUILD_ID."
  ok "Production build is ready."
fi

# ============================================================================
# 2. Pick a guaranteed-free port
# ============================================================================
PORT="$(python3 - "${HINA_PORT:-${PORT:-3000}}" <<'PY'
import socket, sys
start = int(sys.argv[1])
for port in range(start, start + 200):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", port))
    except OSError:
        continue
    else:
        print(port)
        break
    finally:
        s.close()
PY
)"
[[ -n "$PORT" ]] || die "No available port found."
export PORT

# ============================================================================
# 3. Clean shutdown handler (kills BOTH Hina & Cloudflare Tunnel together)
# ============================================================================
APP_PID=""
TUNNEL_PID=""

cleanup() {
  local code=$?
  trap - INT TERM EXIT
  printf '\n'
  info "Shutting down Hina & Cloudflare Tunnel..."
  if [[ -n "$TUNNEL_PID" ]] && kill -0 "$TUNNEL_PID" 2>/dev/null; then
    kill -TERM "$TUNNEL_PID" 2>/dev/null || true
    wait "$TUNNEL_PID" 2>/dev/null || true
  fi
  if [[ -n "$APP_PID" ]] && kill -0 "$APP_PID" 2>/dev/null; then
    kill -TERM -- "-$APP_PID" 2>/dev/null || kill -TERM "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  rm -f "$TUNNEL_URL_FILE"
  ok "Stopped cleanly."
  exit "$code"
}
trap cleanup INT TERM EXIT

# ============================================================================
# 4. Start Hina FIRST & wait until HTTP responds (prevents 502 Bad Gateway!)
# ============================================================================
: > "$APP_LOG"
: > "$TUNNEL_LOG"
rm -f "$TUNNEL_URL_FILE"

cd "$ROOT_DIR"
info "Starting Hina ($MODE) on http://127.0.0.1:$PORT ..."
if [[ "$MODE" == "prod" ]]; then
  setsid npm run start -- --port "$PORT" >> "$APP_LOG" 2>&1 < /dev/null &
else
  setsid npm run dev -- --port "$PORT" >> "$APP_LOG" 2>&1 < /dev/null &
fi
APP_PID=$!

APP_READY=0
for _ in {1..90}; do
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    tail -n 30 "$APP_LOG" >&2 || true
    die "Hina crashed during startup. See $APP_LOG"
  fi
  if python3 - "$PORT" <<'PY' >/dev/null 2>&1
import sys, urllib.request, urllib.error
try:
    urllib.request.urlopen(f"http://127.0.0.1:{sys.argv[1]}", timeout=1.5)
except urllib.error.HTTPError:
    pass  # Any HTTP status means server is listening
PY
  then
    APP_READY=1
    break
  fi
  sleep 1
done

((APP_READY)) || { tail -n 30 "$APP_LOG" >&2 || true; die "Hina did not respond on port $PORT within 90s."; }
ok "Hina is live at ${C_CYAN}http://127.0.0.1:$PORT${C_RESET}"

# ============================================================================
# 5. Start Cloudflare Quick Tunnel pointed at that exact live port
# ============================================================================
info "Starting Cloudflare Quick Tunnel → http://127.0.0.1:$PORT ..."
cloudflared tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate >> "$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!

TUNNEL_URL=""
for _ in {1..60}; do
  if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    tail -n 30 "$TUNNEL_LOG" >&2 || true
    die "cloudflared exited unexpectedly. See $TUNNEL_LOG"
  fi
  TUNNEL_URL="$(grep -Eo 'https://[A-Za-z0-9.-]+\.trycloudflare\.com' "$TUNNEL_LOG" | tail -n 1 || true)"
  if [[ -n "$TUNNEL_URL" ]]; then
    printf '%s\n' "$TUNNEL_URL" > "$TUNNEL_URL_FILE"
    chmod 0644 "$TUNNEL_URL_FILE"
    break
  fi
  sleep 0.5
done

[[ -n "$TUNNEL_URL" ]] || die "Timed out waiting for Cloudflare Tunnel URL. See $TUNNEL_LOG"

# Wait briefly for DNS propagation (zero dig dependency)
DNS_IP=""
for _ in {1..20}; do
  DNS_IP="$(python3 - "$TUNNEL_URL" <<'PY' 2>/dev/null || true
import socket, sys, urllib.parse
host = urllib.parse.urlparse(sys.argv[1]).hostname or ""
infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
print(sorted({i[4][0] for i in infos})[0])
PY
)"
  [[ -n "$DNS_IP" ]] && break
  sleep 1
done

# ============================================================================
# 6. Print clean summary banner & monitor both processes in one terminal
# ============================================================================
printf '\n%s┌──────────────────────────────────────────────────────────┐%s\n' "$C_VIOLET" "$C_RESET"
printf '%s│%s  %sHina + Cloudflare Tunnel Running%s                        %s│%s\n' "$C_VIOLET" "$C_RESET" "$C_BOLD" "$C_RESET" "$C_VIOLET" "$C_RESET"
printf '%s├──────────────────────────────────────────────────────────┤%s\n' "$C_VIOLET" "$C_RESET"
printf '%s│%s  Local   : %shttp://127.0.0.1:%-28s%s│%s\n' "$C_VIOLET" "$C_RESET" "$C_CYAN" "$PORT" "$C_VIOLET" "$C_RESET"
printf '%s│%s  Public  : %s%s%s\n' "$C_VIOLET" "$C_RESET" "$C_CYAN$C_BOLD" "$TUNNEL_URL" "$C_RESET"
if [[ -n "$DNS_IP" ]]; then
  printf '%s│%s  DNS     : %s✓ resolved (%s)%s\n' "$C_VIOLET" "$C_RESET" "$C_GREEN" "$DNS_IP" "$C_RESET"
else
  printf '%s│%s  DNS     : %s! still propagating — wait ~30s or try mobile%s\n' "$C_VIOLET" "$C_RESET" "$C_YELLOW" "$C_RESET"
fi
printf '%s│%s  Mode    : %s  (App PID: %s, Tunnel PID: %s)\n' "$C_VIOLET" "$C_RESET" "$MODE" "$APP_PID" "$TUNNEL_PID"
printf '%s│%s  Logs    : %s\n' "$C_VIOLET" "$C_RESET" "$APP_LOG"
printf '%s└──────────────────────────────────────────────────────────┘%s\n' "$C_VIOLET" "$C_RESET"
printf '%sPress Ctrl+C to stop both Hina and the tunnel together.%s\n\n' "$C_DIM" "$C_RESET"

# Keep running until either process exits
while true; do
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    warn "Hina stopped unexpectedly — shutting down tunnel."
    tail -n 25 "$APP_LOG" >&2 || true
    exit 1
  fi
  if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    warn "Cloudflare Tunnel stopped unexpectedly — shutting down Hina."
    tail -n 25 "$TUNNEL_LOG" >&2 || true
    exit 1
  fi
  sleep 2
done
