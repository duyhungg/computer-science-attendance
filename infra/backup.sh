#!/usr/bin/env bash
# Daily Postgres backup. Cron example:
#   15 2 * * * cd /opt/attendance && bash infra/backup.sh >> /var/log/attendance-backup.log 2>&1
#
# Optional, in .env (see docs/backup.md):
#   BACKUP_PASSPHRASE_FILE=/root/attendance-backup.key   encrypt dumps (AES-256, openssl)
#   BACKUP_RCLONE_REMOTE=r2:attendance-backups           copy each dump off the server (rclone)
#   BACKUP_KEEP_DAYS=14  BACKUP_REMOTE_KEEP_DAYS=60       how long to keep them here / there
# The dump holds face embeddings and personal data: an off-site copy must be encrypted, so
# BACKUP_RCLONE_REMOTE without BACKUP_PASSPHRASE_FILE is refused.
set -euo pipefail
cd "$(dirname "$0")/.."

# Read one variable from .env without sourcing it (values may contain spaces or $).
env_get() { [ -f .env ] && grep -E "^$1=" .env | tail -n1 | cut -d= -f2- || true; }

passphrase_file=$(env_get BACKUP_PASSPHRASE_FILE)
remote=$(env_get BACKUP_RCLONE_REMOTE)
keep_days=$(env_get BACKUP_KEEP_DAYS)
remote_keep_days=$(env_get BACKUP_REMOTE_KEEP_DAYS)
keep_days=${keep_days:-14}
remote_keep_days=${remote_keep_days:-60}

if [ -n "$remote" ] && [ -z "$passphrase_file" ]; then
  echo "BACKUP_RCLONE_REMOTE needs BACKUP_PASSPHRASE_FILE: off-site dumps must be encrypted"; exit 1
fi
if [ -n "$passphrase_file" ] && [ ! -s "$passphrase_file" ]; then
  echo "BACKUP_PASSPHRASE_FILE=$passphrase_file is missing or empty"; exit 1
fi

umask 077
mkdir -p backups
name="attendance-$(date +%F-%H%M)"
tmp="backups/.$name.partial"
trap 'rm -f "$tmp"' EXIT

# Write to a temporary file first so a failed dump never replaces a good one.
docker compose exec -T postgres pg_dump -U attendance attendance | gzip >"$tmp"
if [ -n "$passphrase_file" ]; then
  out="backups/$name.sql.gz.enc"
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$passphrase_file" -in "$tmp" -out "$out"
  rm -f "$tmp"
else
  out="backups/$name.sql.gz"
  mv "$tmp" "$out"
fi
echo "$(date '+%Y-%m-%dT%H:%M:%S%z') backup $out ($(du -h "$out" | cut -f1))"

find backups -maxdepth 1 -name 'attendance-*.sql.gz*' -mtime "+$keep_days" -delete

if [ -n "$remote" ]; then
  rclone copy "$out" "$remote" --no-traverse
  rclone delete "$remote" --min-age "${remote_keep_days}d" --include 'attendance-*.sql.gz.enc'
  echo "$(date '+%Y-%m-%dT%H:%M:%S%z') copied to $remote"
fi
