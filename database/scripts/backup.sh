#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
OUT_DIR="${1:-$(dirname "$0")/../backups}"
mkdir -p "$OUT_DIR"
FILE="$OUT_DIR/retailpos_backup_$(date +%Y%m%d_%H%M%S).sql"
pg_dump --dbname="$DATABASE_URL" --no-owner --no-privileges --clean --if-exists --file="$FILE"
echo "Backup saved to $FILE"
