#!/usr/bin/env bash
# Restore drill: proves a DevDesk backup can be restored into a clean database.
#
# Run it on your own computer, from the repository root, with Docker running:
#
#   bash deploy/scripts/restore-test.sh <backup.dump.age> <age-private-key-file>
#   bash deploy/scripts/restore-test.sh <backup.dump>          # an unencrypted dump
#
# It starts a throwaway PostgreSQL 17 container on 127.0.0.1, restores the dump
# into an empty database, asks Prisma whether every migration in this checkout
# is applied, prints the row count of every table, then deletes the container
# and the decrypted copy. Nothing else is touched, and nothing is uploaded.
set -Eeuo pipefail
umask 077
# Git Bash on Windows: do not rewrite arguments that start with "/".
export MSYS_NO_PATHCONV=1

IMAGE="${RESTORE_IMAGE:-postgres:17-alpine}"
PORT="${RESTORE_PORT:-55432}"
DB=devdesk_restore

fail() {
  echo "restore-test: $*" >&2
  exit 1
}

[[ $# -ge 1 && $# -le 2 ]] || fail "usage: restore-test.sh <backup file> [age private key file]"
backup="$1"
identity="${2:-}"
[[ -f "$backup" ]] || fail "backup file not found: $backup"
[[ -f packages/database/prisma.config.ts ]] || fail "run this from the DevDesk repository root."
command -v docker >/dev/null || fail "docker is not installed."
docker info >/dev/null 2>&1 || fail "Docker is not running."

work="$(mktemp -d)"
container="devdesk-restore-drill-$$"
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT

dump="$backup"
if [[ "$backup" == *.age ]]; then
  [[ -n "$identity" && -f "$identity" ]] || fail "an encrypted backup needs the age private key file."
  command -v age >/dev/null || fail "age is not installed."
  dump="$work/backup.dump"
  age --decrypt --identity "$identity" --output "$dump" "$backup"
fi

password="$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')"
echo "restore-test: starting a clean PostgreSQL container ($IMAGE) on 127.0.0.1:$PORT"
docker run -d --name "$container" \
  -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB="$DB" \
  -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null

# Ask over TCP: during first start-up the image runs a socket-only server that
# would answer too early.
for _ in $(seq 1 60); do
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -U postgres -d "$DB"; then break; fi
  sleep 1
done
docker exec "$container" pg_isready -q -h 127.0.0.1 -U postgres -d "$DB" \
  || fail "the database container did not become ready."

echo "restore-test: restoring $(basename -- "$backup")"
# --no-owner/--no-acl: the production roles do not exist here. --exit-on-error:
# any failed statement fails the drill instead of being skipped.
docker exec -i "$container" pg_restore --no-owner --no-acl --exit-on-error \
  -U postgres -d "$DB" <"$dump"

echo "restore-test: checking migrations against this checkout"
# Point Prisma at the drill database only. MIGRATE_DATABASE_URL is set to blank
# so a value in the shell or in .env cannot redirect the check.
DATABASE_URL="postgresql://postgres:$password@127.0.0.1:$PORT/$DB" MIGRATE_DATABASE_URL= \
  npm run --silent migrate:status -w @devdesk/database \
  || fail "Prisma reports the restored database is not up to date with this checkout."

echo "restore-test: rows per table"
docker exec "$container" psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 -c "
  SELECT table_name AS \"table\",
         (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', table_name), false, true, '')))[1]::text::bigint AS rows
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  ORDER BY table_name;"

echo "restore-test: PASSED. The container and any decrypted copy are being deleted."
