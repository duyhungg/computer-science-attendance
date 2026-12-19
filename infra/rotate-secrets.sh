#!/usr/bin/env bash
# Rotate JWT_SECRET and/or POSTGRES_PASSWORD on the server. Run from the repo root on the VPS:
#   bash infra/rotate-secrets.sh          # both
#   bash infra/rotate-secrets.sh --jwt    # only JWT_SECRET: everybody has to sign in again
#   bash infra/rotate-secrets.sh --db     # only POSTGRES_PASSWORD
# New values go into .env only and are never printed. The previous .env is kept as
# .env.bak-<time> (mode 600); delete it once everything works.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "Missing .env"; exit 1; }
do_jwt=1
do_db=1
case "${1:-}" in
  --jwt) do_db=0 ;;
  --db) do_jwt=0 ;;
  "") ;;
  *) echo "Usage: $0 [--jwt | --db]"; exit 2 ;;
esac

# Hex only: safe inside .env, the database URL and SQL quotes.
random_hex() { openssl rand -hex "$1"; }

# Replace NAME=... in .env (or append it), keeping the file private.
set_var() {
  local name=$1 value=$2 tmp
  tmp=$(mktemp .env.XXXXXX)
  chmod 600 "$tmp"
  if grep -q "^${name}=" .env; then
    awk -v n="$name" -v v="$value" 'index($0, n "=") == 1 { print n "=" v; next } { print }' .env >"$tmp"
  else
    cat .env >"$tmp"
    printf '%s=%s\n' "$name" "$value" >>"$tmp"
  fi
  mv "$tmp" .env
}

backup=".env.bak-$(date +%Y%m%d-%H%M%S)"
cp .env "$backup"
chmod 600 "$backup" .env
echo "Saved the current .env as $backup"

if [ "$do_db" = 1 ]; then
  if ! docker compose ps --status running --services | grep -qx postgres; then
    echo "postgres is not running: start the stack first (docker compose up -d)"; exit 1
  fi
  new_pg=$(random_hex 24)
  # Change it in the database first: if this fails, .env is untouched. Inside the container psql
  # uses the local socket (no password), and the SQL goes on stdin, not on the command line.
  printf "ALTER USER attendance WITH PASSWORD '%s';\n" "$new_pg" |
    docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U attendance -d attendance >/dev/null
  set_var POSTGRES_PASSWORD "$new_pg"
  echo "POSTGRES_PASSWORD changed."
fi

if [ "$do_jwt" = 1 ]; then
  set_var JWT_SECRET "$(random_hex 32)"
  echo "JWT_SECRET changed: everybody has to sign in again."
fi

# Restart what reads them (the database keeps its data; its own variable only matters at init).
docker compose up -d --force-recreate api worker

echo -n "Waiting for the API"
for _ in $(seq 1 45); do
  if docker compose exec -T api python -c \
    "import urllib.request; urllib.request.urlopen('http://localhost:8000/healthz')" >/dev/null 2>&1; then
    echo " OK"
    echo "Done. Check the site, then delete $backup."
    exit 0
  fi
  echo -n "."
  sleep 2
done
echo
echo "The API did not come back. See: docker compose logs --tail 50 api"
echo "The previous values are in $backup (the database already uses the new password)."
exit 1
