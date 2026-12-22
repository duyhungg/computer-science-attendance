#!/usr/bin/env bash
# First deploy on a fresh Ubuntu VPS, in one command (run as root from the repo root):
#   bash infra/first-deploy.sh            # no domain: site served over http://<server-ip>
#   bash infra/first-deploy.sh example.com  # with a domain pointing at this server (auto HTTPS)
#   HTTP_PORT=8110 bash infra/first-deploy.sh # server already uses 80/443: serve on http://<ip>:8110
# Sign-in is Google only (ADR 0006), so give the OAuth client and the admin's Google email:
#   ADMIN_EMAIL=you@gmail.com GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... bash infra/first-deploy.sh example.com
# Safe to re-run: it keeps an existing .env and an existing admin.
set -euo pipefail
cd "$(dirname "$0")/.."

ADMIN_EMAIL="${ADMIN_EMAIL:-}"
if [ -z "$ADMIN_EMAIL" ] || { [ ! -f .env ] && [ -z "${GOOGLE_CLIENT_ID:-}" ]; }; then
  echo "Set ADMIN_EMAIL (a Google account) and, for a new .env, GOOGLE_CLIENT_ID: sign-in is Google only."
  exit 1
fi

DOMAIN_ARG="${1:-}"
HTTP_PORT="${HTTP_PORT:-}"
if [ -n "$HTTP_PORT" ] && ss -ltn | grep -qE ":($HTTP_PORT|$((HTTP_PORT + 1)))\b"; then
  echo "Port $HTTP_PORT or $((HTTP_PORT + 1)) is already in use, pick another HTTP_PORT"; exit 1
fi
IP="$(curl -fsS https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"

echo "== 1/5 Swap + Docker"
bash infra/setup-vps.sh 4

echo "== 2/5 .env"
if [ ! -f .env ]; then
  BINDS=""
  if [ -n "$DOMAIN_ARG" ]; then DOMAIN="$DOMAIN_ARG"; ORIGIN="https://$DOMAIN_ARG"
  elif [ -n "$HTTP_PORT" ]; then
    DOMAIN=":80"; ORIGIN="http://$IP:$HTTP_PORT"
    BINDS="HTTP_BIND=$HTTP_PORT
HTTPS_BIND=127.0.0.1:$((HTTP_PORT + 1))"
  else DOMAIN=":80"; ORIGIN="http://$IP"; fi
  MEM_GB=$(awk '/MemTotal/ {print int($2/1024/1024)}' /proc/meminfo)
  DET=960; [ "$MEM_GB" -ge 6 ] && DET=1280
  cat > .env <<EOF
DOMAIN=$DOMAIN
APP_ENV=production
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
FACE_ENGINE=insightface
INSIGHTFACE_DET_SIZE=$DET
MATCH_THRESHOLD_HIGH=0.55
MATCH_THRESHOLD_LOW=0.40
MATCH_GAP_SCORE=0.45
MATCH_MIN_GAP=0.12
RETENTION_DAYS_AFTER_SEMESTER=30
CORS_ORIGINS=$ORIGIN
GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET:-}
$BINDS
EOF
  chmod 600 .env
  echo "created .env (DOMAIN=$DOMAIN)"
else
  echo ".env already exists, keeping it"
fi

echo "== 3/5 Build and start (10-30 minutes on a 1-core server)"
bash infra/deploy.sh

echo "== 4/5 Waiting for the API"
for _ in $(seq 1 60); do
  docker compose exec -T api python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/healthz')" 2>/dev/null && break
  sleep 5
done

echo "== 5/5 Admin account + daily jobs"
# Creates the admin, or makes an existing lecturer/admin account with that email the admin.
docker compose exec -T api python -m app.cli create-admin "$ADMIN_EMAIL" "Admin"
REPO="$(pwd)"
( crontab -l 2>/dev/null | grep -v 'attendance' || true
  echo "15 2 * * * cd $REPO && bash infra/backup.sh >> /var/log/attendance-backup.log 2>&1 # attendance"
  echo "30 3 * * * cd $REPO && docker compose run --rm -T --no-deps api python -m app.worker.cleanup >> /var/log/attendance-cleanup.log 2>&1 # attendance"
  echo "0 4 1 * * cd $REPO && bash infra/restore.sh --check latest >> /var/log/attendance-restore-check.log 2>&1 # attendance"
) | crontab -

echo
echo "================ DONE ================"
grep '^CORS_ORIGINS=' .env | sed 's/^CORS_ORIGINS=/Open: /'
echo "Sign in with Google as $ADMIN_EMAIL (add the site to the OAuth client's origins first)."
