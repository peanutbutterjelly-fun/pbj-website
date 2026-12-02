#!/usr/bin/env bash
# Runs ALL of PB&J on this computer. Nothing here talks to the live Supabase, Railway or Vercel.
#   database + sign-in + photo storage   local Supabase (in Docker)
#   server (backend/)                    http://localhost:8000
#   website (frontend/)                  http://localhost:5173
#   sign-in emails land here             http://127.0.0.1:54324   (no real email is sent)
#
#   ./run_local.sh          start everything (Ctrl+C stops the server and website)
#   ./run_local.sh stop     also shut down the local database
#   ./run_local.sh check    run the pull request checks here, in Docker, before opening a PR
#   ./run_local.sh reset    wipe the LOCAL database and build it again from supabase/migrations
#   ./run_local.sh seed     fill the local copy with dummy people, events, chats and requests (while it is running)
set -euo pipefail
cd "$(dirname "$0")"

WEB_PORT=5173
API_PORT=8000
say() { printf '\n== %s\n' "$*"; }
die() { printf 'run_local: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker is missing. Install Docker Desktop."
command -v npm >/dev/null || die "Node.js is missing."

# The same Supabase tool version GitHub deploys with (.github/workflows/), so config.toml means the same here and there
supa() { npx -y supabase@2.98.2 "$@"; }

if [ "${1:-}" = "stop" ]; then supa stop; exit 0; fi

if [ "${1:-}" = "check" ]; then exec scripts/check_local.sh; fi

if [ "${1:-}" = "seed" ]; then
  curl -fs "http://localhost:$API_PORT/api/health/db" >/dev/null 2>&1 || die "Start ./run_local.sh first, then run the seed in another tab."
  status="$(supa status -o env 2>/dev/null)"
  value() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -n 1; }
  SB_URL="$(value API_URL)" DB_URL="$(value DB_URL)" SB_SECRET="$(value SERVICE_ROLE_KEY)" SB_KEY="$(value ANON_KEY)" \
    API_URL="http://localhost:$API_PORT" exec backend/.venv/bin/python supabase/seed_local.py
fi

if ! docker info >/dev/null 2>&1; then
  say "Starting Docker"
  open -a Docker 2>/dev/null || die "Start Docker, then run this again."
  for _ in $(seq 1 90); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || die "Docker didn't start. Open the Docker app, finish any setup it asks for, then run this again."
fi

for port in "$WEB_PORT" "$API_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then die "Port $port is already in use. Stop whatever is using it (another copy of the site?) and run this again."; fi
done

say "Local database and sign-in (the first time downloads a few GB, so give it a while)"
supa start
if [ "${1:-}" = "reset" ]; then supa db reset --local; else supa migration up --local; fi

# Read the local addresses and the local (throwaway) website key from the running copy
status="$(supa status -o env 2>/dev/null)"
value() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -n 1; }
SB_URL="$(value API_URL)"
DB_URL="$(value DB_URL)"
SB_KEY="$(value PUBLISHABLE_KEY)"; [ -n "$SB_KEY" ] || SB_KEY="$(value ANON_KEY)"
[ -n "$SB_URL" ] && [ -n "$DB_URL" ] && [ -n "$SB_KEY" ] || die "Couldn't read the local Supabase settings (supabase status)."

# Safety catch: refuse to start if anything points away from this computer
for url in "$SB_URL" "$DB_URL"; do
  case "$url" in *127.0.0.1*|*localhost*) ;; *) die "Refusing to run: $url is not on this computer." ;; esac
done

say "Server packages"
if [ ! -x backend/.venv/bin/python ]; then
  PY=""
  for p in python3.12 python3.13 python3; do
    if command -v "$p" >/dev/null && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then PY="$p"; break; fi
  done
  [ -n "$PY" ] || die "Python 3.11 or newer is needed: brew install python@3.12"
  "$PY" -m venv backend/.venv
fi
backend/.venv/bin/python -m pip install -q -r backend/requirements.txt

say "Website packages"
[ -d frontend/node_modules ] || (cd frontend && npm ci)

say "Server on http://localhost:$API_PORT"
(
  cd backend
  exec env ENVIRONMENT=development \
    SUPABASE_URL="$SB_URL" DATABASE_URL="$DB_URL" SUPABASE_SECRET_KEY="" \
    CORS_ORIGINS="[\"http://localhost:$WEB_PORT\",\"http://127.0.0.1:$WEB_PORT\"]" \
    .venv/bin/python -m uvicorn app.main:app --port "$API_PORT" --reload
) &
API_PID=$!
trap 'kill "$API_PID" 2>/dev/null || true' EXIT INT TERM

for _ in $(seq 1 30); do
  curl -fs "http://localhost:$API_PORT/api/health/db" >/dev/null 2>&1 && break
  kill -0 "$API_PID" 2>/dev/null || die "The server stopped while starting (see the messages above)."
  sleep 1
done
curl -fs "http://localhost:$API_PORT/api/health/db" >/dev/null || die "The server can't reach the local database."

say "Website on http://localhost:$WEB_PORT   |   sign-in emails: http://127.0.0.1:54324"
cd frontend
# These override frontend/.env.local, so a file pointing at the live services is ignored here
VITE_SUPABASE_URL="$SB_URL" VITE_SUPABASE_ANON_KEY="$SB_KEY" VITE_API_URL="http://localhost:$API_PORT" \
  node_modules/.bin/vite --port "$WEB_PORT" --strictPort
