#!/usr/bin/env bash
# First deploy on a fresh Ubuntu VPS, in one command (run as root from the repo root):
#   bash infra/first-deploy.sh            # no domain: site served over http://<server-ip>
#   bash infra/first-deploy.sh example.com  # with a domain pointing at this server (auto HTTPS)
# Safe to re-run: it keeps an existing .env and an existing admin.
set -euo pipefail
cd "$(dirname "$0")/.."

DOMAIN_ARG="${1:-}"
IP="$(curl -fsS https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"

echo "== 1/5 Swap + Docker"
bash infra/setup-vps.sh 4

echo "== 2/5 .env"
if [ ! -f .env ]; then
  if [ -n "$DOMAIN_ARG" ]; then DOMAIN="$DOMAIN_ARG"; ORIGIN="https://$DOMAIN_ARG"
  else DOMAIN=":80"; ORIGIN="http://$IP"; fi
  cat > .env <<EOF
DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
FACE_ENGINE=insightface
INSIGHTFACE_DET_SIZE=960
MATCH_THRESHOLD_HIGH=0.55
MATCH_THRESHOLD_LOW=0.40
RETENTION_DAYS_AFTER_SEMESTER=30
CORS_ORIGINS=$ORIGIN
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
ADMIN_FILE=/root/attendance-admin.txt
if [ ! -f "$ADMIN_FILE" ]; then
  ADMIN_PASS="$(openssl rand -base64 12 | tr -d '/+=')"
  docker compose exec -T api python -m app.cli create-admin admin@attendance.local "$ADMIN_PASS" "Admin"
  printf 'email: admin@attendance.local\npassword: %s\n' "$ADMIN_PASS" > "$ADMIN_FILE"
  chmod 600 "$ADMIN_FILE"
fi
REPO="$(pwd)"
( crontab -l 2>/dev/null | grep -v 'attendance' || true
  echo "15 2 * * * cd $REPO && bash infra/backup.sh >> /var/log/attendance-backup.log 2>&1 # attendance"
  echo "30 3 * * * cd $REPO && docker compose exec -T api python -m app.worker.cleanup >> /var/log/attendance-cleanup.log 2>&1 # attendance"
) | crontab -

echo
echo "================ DONE ================"
if [ -n "$DOMAIN_ARG" ]; then echo "Open: https://$DOMAIN_ARG"; else echo "Open: http://$IP"; fi
cat "$ADMIN_FILE"
echo "(saved in $ADMIN_FILE)"
