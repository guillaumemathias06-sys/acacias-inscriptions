#!/usr/bin/env bash
# Sauvegarde PostgreSQL (format custom, compressé). Usage : DATABASE_URL=... npm run backup [dossier]
set -euo pipefail
DIR="${1:-./backups}"
mkdir -p "$DIR"
FILE="$DIR/acacias-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$FILE"
pg_restore --list "$FILE" > /dev/null   # vérification de lisibilité
echo "Sauvegarde : $FILE ($(du -h "$FILE" | cut -f1))"
# Restauration (base vide) : pg_restore --clean --if-exists --no-owner --dbname="$TARGET_DATABASE_URL" "$FILE"
