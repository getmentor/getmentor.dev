#!/usr/bin/env bash
# Full logical backup of the GetMentor database (Yandex Managed PostgreSQL).
#
# Produces a compressed pg_dump archive (-Fc) plus a .sha256 checksum, verifies
# the archive is readable, and prunes old backups.
#
# Configuration comes from environment variables, optionally loaded from
# backup/.env.backup (gitignored) — see backup/.env.backup.example.
# Connect either with discrete PG* variables or a full BACKUP_DATABASE_URL
# (postgres://user:pass@host:port/db?sslmode=verify-full).
#
# Usage:
#   ./backup/backup-db.sh                 # uses backup/.env.backup if present
#   BACKUP_ENV_FILE=/path/to/env ./backup/backup-db.sh
#
# Restore:
#   pg_restore --no-owner --no-privileges -d "<target connection>" <file>.dump
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="${BACKUP_ENV_FILE:-$SCRIPT_DIR/.env.backup}"

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
fi

DB_URL="${BACKUP_DATABASE_URL:-}"
if [ -n "$DB_URL" ]; then
    conn=(-d "$DB_URL")
    db_label="connection URL"
else
    : "${PGHOST:?Set PGHOST (e.g. c-<cluster-id>.rw.mdb.yandexcloud.net) or BACKUP_DATABASE_URL}"
    export PGHOST
    conn=()
fi
export PGPORT="${PGPORT:-6432}"
export PGDATABASE="${PGDATABASE:-getmentor}"
export PGUSER="${PGUSER:-getmentor}"
export PGSSLMODE="${PGSSLMODE:-verify-full}"
export PGTARGETSESSIONATTRS="${PGTARGETSESSIONATTRS:-read-write}"
db_label="${db_label:-$PGHOST:$PGPORT}"

BACKUP_DIR="${BACKUP_DIR:-$HOME/getmentor-backups}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
CA_URL="https://storage.yandexcloud.net/cloud-certs/CA.pem"
export PGSSLROOTCERT="${PGSSLROOTCERT:-$HOME/.postgresql/root.crt}"

# Homebrew's libpq is keg-only, so add it to PATH if it's installed.
for dir in /opt/homebrew/opt/libpq/bin /usr/local/opt/libpq/bin; do
    [ -d "$dir" ] && PATH="$dir:$PATH"
done
command -v pg_dump >/dev/null || die "pg_dump not found (macOS: brew install libpq; Debian/Ubuntu: apt install postgresql-client)"
command -v pg_restore >/dev/null || die "pg_restore not found"
command -v psql >/dev/null || die "psql not found"

if command -v sha256sum >/dev/null; then
    sha256() { sha256sum "$1"; }
else
    sha256() { shasum -a 256 "$1"; }
fi

# Yandex root CA, needed for sslmode=verify-full.
if [ ! -s "$PGSSLROOTCERT" ]; then
    log "Downloading Yandex Cloud root CA to $PGSSLROOTCERT"
    mkdir -p "$(dirname "$PGSSLROOTCERT")"
    curl -fsSL "$CA_URL" -o "$PGSSLROOTCERT"
fi

# Ask once instead of letting psql and pg_dump prompt separately.
if [ -z "$DB_URL" ] && [ -z "${PGPASSWORD:-}" ] && [ ! -f "${PGPASSFILE:-$HOME/.pgpass}" ]; then
    [ -t 0 ] || die "No password: set PGPASSWORD or create ~/.pgpass for non-interactive runs"
    read -r -s -p "Password for $PGUSER@$PGHOST: " PGPASSWORD
    echo
    export PGPASSWORD
fi

# pg_dump must not be older than the server.
server_major=$(psql ${conn[@]+"${conn[@]}"} -tAX -c "show server_version_num" | awk '{print int($1 / 10000)}')
client_major=$(pg_dump --version | awk '{print $NF}' | cut -d. -f1)
[ -n "$server_major" ] || die "Could not connect to $db_label"
if [ "$client_major" -lt "$server_major" ]; then
    die "pg_dump $client_major is older than server $server_major; install a newer client"
fi

mkdir -p "$BACKUP_DIR"
stamp=$(date -u '+%Y%m%d-%H%M%SZ')
target="$BACKUP_DIR/${PGDATABASE}-${stamp}.dump"
partial="$target.partial"
trap 'rm -f "$partial"' EXIT

log "Dumping $PGDATABASE from $db_label (server $server_major, pg_dump $client_major)"
pg_dump ${conn[@]+"${conn[@]}"} -Fc --no-owner --no-privileges -f "$partial"

log "Verifying archive"
objects=$(pg_restore --list "$partial" | grep -cv '^;' || true)
[ "$objects" -gt 0 ] || die "Archive has no objects"

mv "$partial" "$target"
(cd "$BACKUP_DIR" && sha256 "$(basename "$target")" > "$(basename "$target").sha256")
log "Backup written: $target ($(du -h "$target" | cut -f1), $objects objects)"

# Keep only the newest $BACKUP_KEEP backups.
# shellcheck disable=SC2012 # filenames are generated above, no special characters
ls -1t "$BACKUP_DIR/$PGDATABASE"-*.dump 2>/dev/null | tail -n +"$((BACKUP_KEEP + 1))" | while read -r old; do
    log "Removing old backup: $(basename "$old")"
    rm -f "$old" "$old.sha256"
done

log "Done"
