#!/usr/bin/env bash
# Daily Postgres backup kept for 14 days. Cron example:
#   15 2 * * * cd /opt/attendance && bash infra/backup.sh >> /var/log/attendance-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
docker compose exec -T postgres pg_dump -U attendance attendance | gzip > "backups/attendance-$(date +%F).sql.gz"
find backups -name 'attendance-*.sql.gz' -mtime +14 -delete
