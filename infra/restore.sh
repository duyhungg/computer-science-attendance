#!/usr/bin/env bash
# Restore a backup made by infra/backup.sh. Run from the repo root on the server.
#
#   bash infra/restore.sh --check backups/attendance-2026-12-19-0215.sql.gz.enc
#       Restore drill: load the dump into a throw-away database, print row counts, drop it.
#       The live database is not touched. Run it monthly (see docs/backup.md).
#       "latest" instead of a file name picks the newest backup in backups/.
#   bash infra/restore.sh backups/attendance-2026-12-19-0215.sql.gz.enc
#       REPLACE the live database with the dump (asks for confirmation; a safety backup of the
#       current database is taken first).
#
# An off-site copy: rclone copy r2:attendance-backups/<file> backups/  then restore it as above.
set -euo pipefail
cd "$(dirname "$0")/.."

check=0
if [ "${1:-}" = "--check" ]; then
  check=1
  shift
fi
file=${1:-}
if [ "$file" = latest ]; then
  file=$(ls -t backups/attendance-*.sql.gz* 2>/dev/null | head -n1 || true)
fi
[ -n "$file" ] && [ -f "$file" ] || { echo "Usage: $0 [--check] <backup file>"; exit 2; }

env_get() { [ -f .env ] && grep -E "^$1=" .env | tail -n1 | cut -d= -f2- || true; }

# Decrypt (if needed) and decompress to stdout.
plain() {
  case "$file" in
    *.enc)
      local key
      key=$(env_get BACKUP_PASSPHRASE_FILE)
      [ -n "$key" ] && [ -s "$key" ] || { echo "Encrypted backup: set BACKUP_PASSPHRASE_FILE in .env" >&2; return 1; }
      openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$key" -in "$file" | gunzip
      ;;
    *.gz) gunzip -c "$file" ;;
    *) cat "$file" ;;
  esac
}

psql_admin() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U attendance "$@"; }

load_into() {
  local db=$1
  psql_admin -d postgres -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" >/dev/null
  psql_admin -d postgres -c "CREATE DATABASE $db" >/dev/null
  plain | psql_admin -d "$db" >/dev/null
}

counts() {
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U attendance -d "$1" -At -F ' ' -c "
    SELECT 'migration', version_num FROM alembic_version
    UNION ALL SELECT 'users', count(*)::text FROM users
    UNION ALL SELECT 'classes', count(*)::text FROM classes
    UNION ALL SELECT 'sessions', count(*)::text FROM sessions
    UNION ALL SELECT 'attendance_records', count(*)::text FROM attendance_records
    UNION ALL SELECT 'face_profiles', count(*)::text FROM face_profiles
    UNION ALL SELECT 'audit_logs', count(*)::text FROM audit_logs"
}

if [ "$check" = 1 ]; then
  scratch=attendance_restore_check
  trap 'psql_admin -d postgres -c "DROP DATABASE IF EXISTS '"$scratch"' WITH (FORCE)" >/dev/null 2>&1 || true' EXIT
  load_into "$scratch"
  echo "Restore drill OK for $file:"
  counts "$scratch" | sed 's/^/  /'
  echo "Live database, for comparison:"
  counts attendance | sed 's/^/  /'
  exit 0
fi

echo "This REPLACES the live database with $file."
echo "Everything changed since that backup is lost (a safety backup is taken first)."
read -r -p "Type RESTORE to continue: " answer
[ "$answer" = "RESTORE" ] || { echo "Cancelled."; exit 1; }

umask 077
mkdir -p backups
safety="backups/before-restore-$(date +%F-%H%M%S).sql.gz"
docker compose exec -T postgres pg_dump -U attendance attendance | gzip >"$safety"
echo "Safety backup: $safety"

# Load into a new database first: a bad file or key leaves the live database untouched.
incoming=attendance_restore_new
trap 'psql_admin -d postgres -c "DROP DATABASE IF EXISTS '"$incoming"' WITH (FORCE)" >/dev/null 2>&1 || true' EXIT
load_into "$incoming"

# Then swap it in; nothing may write meanwhile.
docker compose stop api worker
psql_admin -d postgres -c "DROP DATABASE attendance WITH (FORCE)" >/dev/null
psql_admin -d postgres -c "ALTER DATABASE $incoming RENAME TO attendance" >/dev/null
docker compose up -d api worker
echo "Restored. Now at:"
counts attendance | sed 's/^/  /'
