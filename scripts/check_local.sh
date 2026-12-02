#!/usr/bin/env bash
# What GitHub checks on a pull request (.github/workflows/), run here first, in the same versions (Node 22, Python 3.12).
# Use it through ./run_local.sh check. It only reads the live repository on GitHub; no live service is touched.
set -euo pipefail
cd "$(dirname "$0")/.."
fail() { printf '\nCHECK FAILED: %s\n' "$*" >&2; exit 1; }
say() { printf '\n== %s\n' "$*"; }

say "Up to date with main"
git fetch -q origin main
behind="$(git rev-list --count HEAD..origin/main)"
[ "$behind" = "0" ] || fail "Your branch is $behind commit(s) behind main. Bring main in first (git merge origin/main)."

say "Database changes"
# A migration already on main must never be edited, renamed or removed: the live database has applied it
changed="$(git diff --name-status origin/main -- supabase/migrations | grep -v '^A' || true)"
[ -z "$changed" ] || fail "Migrations already on main were changed. Add a new file instead:
$changed"
newest="$(git ls-tree --name-only origin/main supabase/migrations/ | sort | tail -n 1)"
for f in $( { git diff --name-only --diff-filter=A origin/main -- supabase/migrations; git ls-files --others --exclude-standard supabase/migrations; } | sort -u ); do
  [[ "$f" > "$newest" ]] || fail "$f is dated before the newest migration on main ($newest). Rename it with a later date, or it fails when deploying."
done
echo "ok"

# A clean copy of exactly what you have (committed or not), without local settings or installed packages
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git ls-files -z --cached --others --exclude-standard frontend backend supabase | while IFS= read -r -d '' f; do [ -f "$f" ] && printf '%s\0' "$f"; done | xargs -0 tar cf - | tar xf - -C "$work"

say "Website builds (Node 22, like GitHub)"
docker run --rm -v "$work:/w" -v pbj-npm-cache:/root/.npm -w /w/frontend node:22 \
  bash -c "npm ci --no-audit --no-fund --loglevel=error && npm run build" || fail "The website doesn't build."

say "Server and database tests (Python 3.12, a real throwaway database)"
# These run on this computer: the test database crashes under Docker's chip emulation on Apple computers
[ -x backend/.venv/bin/python ] || fail "Run ./run_local.sh once first (it sets up the server)."
backend/.venv/bin/python -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))' || fail "backend/.venv isn't Python 3.12 (GitHub's version). Delete backend/.venv and run ./run_local.sh again."
backend/.venv/bin/python -m pip install -q -r backend/requirements-dev.txt 2>&1 | grep -v notice || true
(cd backend && .venv/bin/python -m pytest -q -rs) | tee "$work/pytest.txt" || fail "Server tests failed."
! grep -q "^SKIPPED" "$work/pytest.txt" || fail "Some tests were skipped, so they prove nothing."

say "Server starts from a clean Linux install (what Railway does)"
docker run --rm -v "$work:/w:ro" -v pbj-pip-cache:/pipcache -w /w/backend -e PYTHONDONTWRITEBYTECODE=1 python:3.12-slim \
  bash -c "pip install -q --cache-dir /pipcache --root-user-action=ignore -r requirements.txt && python -c 'import app.main'" || fail "The server doesn't start from a clean install."

say "Pull request guard"
[ -z "$(git status --porcelain -- frontend backend supabase)" ] || echo "Note: you have changes that aren't committed yet. The guard below only looks at commits."
[ -d frontend/node_modules ] || (cd frontend && npm ci --no-audit --no-fund)
(cd frontend && npm run check) || fail "The pull request guard found a problem."

printf '\nAll checks passed. Titles must follow AGENTS.md: feat/fix/chore(frontend) deploys the site, (backend) deploys the server.\n'
