#!/usr/bin/env bash
# Nightly encrypted backup of the DevDesk database.
#
# Installed as /usr/local/sbin/devdesk-backup and run by devdesk-backup.service,
# which loads /etc/devdesk/backup.env. Steps:
#   1. pg_dump (custom format) as the read-only role devdesk_backup;
#   2. encrypt to the age public key, so the server cannot read old backups;
#   3. upload to Object Storage under daily/, and on Sundays also weekly/;
#   4. record the success in last-success, then delete local copies older
#      than KEEP_LOCAL_DAYS.
# Retention in the bucket is set by lifecycle rules, not by this script.
#
# Alerts: when BACKUP_PING_URL is set, the script calls <url>/start when it
# begins, <url> on success and <url>/fail on any failure. With a "dead man's
# switch" service that alerts when the success call does not arrive on time,
# you are also told when the backup never ran at all (for example, the VM is
# gone). The URL is a secret: anyone holding it can mark backups as healthy.
set -Eeuo pipefail
umask 077

partial=""
ping_url="${BACKUP_PING_URL:-}"

ping() {
  [[ -n "$ping_url" ]] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$ping_url$1" \
    || echo "devdesk-backup: could not reach the alert URL." >&2
}

on_exit() {
  local status=$?
  # A failed dump, encryption or upload never leaves a file that looks complete.
  [[ -n "$partial" ]] && rm -f -- "$partial"
  if [[ $status -ne 0 ]]; then
    echo "devdesk-backup: FAILED (exit $status)." >&2
    ping /fail
  fi
}
trap on_exit EXIT

fail() {
  echo "devdesk-backup: $*" >&2
  exit 1
}

if [[ -n "$ping_url" ]]; then
  command -v curl >/dev/null || { ping_url=""; fail "curl is not installed, so alerts cannot be sent."; }
  [[ "$ping_url" == https://* ]] || { ping_url=""; fail "BACKUP_PING_URL must start with https://."; }
fi
ping /start

: "${PGDATABASE:?PGDATABASE is not set (see backup.env)}"
: "${PGUSER:?PGUSER is not set (see backup.env)}"
: "${BACKUP_RECIPIENTS_FILE:?BACKUP_RECIPIENTS_FILE is not set (see backup.env)}"
: "${BACKUP_REMOTE:?BACKUP_REMOTE is not set (see backup.env)}"
BACKUP_DIR="${BACKUP_DIR:-/var/lib/devdesk-backup}"
KEEP_LOCAL_DAYS="${KEEP_LOCAL_DAYS:-2}"

for tool in pg_dump age rclone; do
  command -v "$tool" >/dev/null || fail "$tool is not installed."
done
[[ -s "$BACKUP_RECIPIENTS_FILE" ]] || fail "the age public key file $BACKUP_RECIPIENTS_FILE is missing or empty."
[[ -d "$BACKUP_DIR" ]] || fail "the backup directory $BACKUP_DIR does not exist."
[[ "$KEEP_LOCAL_DAYS" =~ ^[0-9]+$ ]] || fail "KEEP_LOCAL_DAYS must be a whole number of days."

stamp="$(date -u +%Y-%m-%dT%H%M%SZ)"
name="devdesk-$stamp.dump.age"
final="$BACKUP_DIR/$name"
partial="$final.partial"

# pipefail makes a pg_dump failure fail the whole pipeline, not just age.
pg_dump --format=custom --no-owner --no-acl \
  | age --encrypt --recipients-file "$BACKUP_RECIPIENTS_FILE" --output "$partial"
[[ -s "$partial" ]] || fail "the encrypted dump is empty."
mv -- "$partial" "$final"
partial=""
size="$(wc -c <"$final" | tr -d ' ')"

# Names are unique per run, so an upload never replaces an earlier backup.
rclone copyto --no-check-dest "$final" "$BACKUP_REMOTE/daily/$name"
if [[ "$(date -u +%u)" == 7 ]]; then
  rclone copyto --no-check-dest "$final" "$BACKUP_REMOTE/weekly/$name"
fi

printf '%s %s %s bytes\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$size" >"$BACKUP_DIR/last-success"
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'devdesk-*.dump.age' -mtime +"$KEEP_LOCAL_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'devdesk-*.dump.age.partial' -delete

echo "devdesk-backup: uploaded $name ($size bytes)."
ping ""
