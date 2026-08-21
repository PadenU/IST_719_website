#!/usr/bin/env bash
set -euo pipefail

backup_dir="/opt/ist719/backups"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="$backup_dir/ist719-$timestamp.sql.gz"

mkdir -p "$backup_dir"
umask 077
docker exec supabase-db pg_dump \
  --username postgres \
  --dbname postgres \
  --format=plain \
  --no-owner \
  --no-privileges |
  gzip -9 > "$backup_file"

gzip -t "$backup_file"
find "$backup_dir" -type f -name 'ist719-*.sql.gz' -mtime +14 -delete
echo "$backup_file"
