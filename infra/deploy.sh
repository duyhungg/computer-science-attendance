#!/usr/bin/env bash
# Build and (re)start the stack on the server. Run from the repo root on the VPS.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "Missing .env (copy .env.example and fill it in)"; exit 1; }

# Build one image at a time: small servers run out of RAM building in parallel.
# api, migrate and worker share the attendance-api:local image, so one build updates all three.
docker compose build api
docker compose build web
docker compose up -d --force-recreate migrate api worker web caddy
docker compose ps
echo "Database migration:"
docker compose exec -T api alembic current || echo "(could not read migration state)"
