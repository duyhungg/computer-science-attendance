#!/usr/bin/env bash
# Build and (re)start the stack on the server. Run from the repo root on the VPS.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "Missing .env (copy .env.example and fill it in)"; exit 1; }

# Build one image at a time: small servers run out of RAM building in parallel.
# api, migrate and worker share the attendance-api:local image, so one build updates all three.
docker compose build api
docker compose build web
# Volumes created before the image made its mount points are owned by root: hand them to the
# `app` user, or the worker cannot download the face model (Permission denied).
docker compose run --rm --no-deps --user root worker \
  chown -R app /home/app/.insightface /srv/api/data
docker compose up -d --force-recreate migrate api worker web caddy
docker compose ps

# The worker loads the face model at start-up; if it cannot, no photo or selfie is processed
# and users only see "the system is busy". Fail the deploy loudly instead.
echo "Waiting for the worker to load the face model..."
worker_ok=0
for _ in $(seq 1 60); do  # first start downloads the model (~300 MB)
  sleep 5
  if docker compose logs --tail=50 worker 2>/dev/null | grep -q "Listening on"; then
    worker_ok=1
    break
  fi
done
if [ "$worker_ok" != 1 ]; then
  echo "ERROR: the worker is not processing jobs after 5 minutes. Last log lines:" >&2
  docker compose logs --tail=40 worker >&2
  exit 1
fi
echo "Worker is running."
echo "Database migration:"
docker compose exec -T api alembic current || echo "(could not read migration state)"
