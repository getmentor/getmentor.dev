#!/usr/bin/env bash
# Scheduled database backups to S3-compatible storage (entrypoint of the
# `backup` container).
#
# Every BACKUP_INTERVAL it runs backup-db.sh, optionally encrypts the dump with
# age, uploads it with its sha256 checksum to
#   s3://$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX/YYYY/MM/<db>-<timestamp>.dump[.age]
# and removes the local copy. Retention is left to a bucket lifecycle rule, so
# the storage key only needs s3:PutObject (see .env.example for bucket setup).
#
# Logs go to stdout and, as JSON lines, to $BACKUP_LOG_FILE for Alloy/Loki.
set -euo pipefail
umask 077

BACKUP_INTERVAL="${BACKUP_INTERVAL:-24h}"
BACKUP_RETRY_INTERVAL="${BACKUP_RETRY_INTERVAL:-15m}"
BACKUP_ON_START="${BACKUP_ON_START:-true}"
BACKUP_S3_BUCKET="${BACKUP_S3_BUCKET:-}"
BACKUP_S3_PREFIX="${BACKUP_S3_PREFIX:-postgres}"
BACKUP_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-https://storage.yandexcloud.net}"
BACKUP_S3_REGION="${BACKUP_S3_REGION:-ru-central1}"
BACKUP_AGE_RECIPIENTS="${BACKUP_AGE_RECIPIENTS:-}"
BACKUP_LOG_FILE="${BACKUP_LOG_FILE:-/var/log/backup/backup.log}"
BACKUP_STATE_DIR="${BACKUP_STATE_DIR:-/var/lib/backup-state}"
WORK_DIR="${BACKUP_WORK_DIR:-/tmp/backup-work}"

log() {
    local level=$1
    shift
    printf '%s [%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$level" "$*"
    if [ -n "$BACKUP_LOG_FILE" ]; then
        # Simple size-based rotation; Alloy follows the file across renames.
        if [ -f "$BACKUP_LOG_FILE" ] && [ "$(wc -c < "$BACKUP_LOG_FILE")" -gt 5242880 ]; then
            mv -f "$BACKUP_LOG_FILE" "$BACKUP_LOG_FILE.1"
        fi
        jq -cn --arg level "$level" --arg message "$*" \
            '{timestamp: (now | todateiso8601), level: $level, message: $message}' \
            >> "$BACKUP_LOG_FILE" 2>/dev/null || true
    fi
}

# "90s", "30m", "6h", "1d" or plain seconds -> seconds.
to_seconds() {
    if [[ $1 =~ ^([0-9]+)([smhd]?)$ ]]; then
        local n=${BASH_REMATCH[1]}
        case ${BASH_REMATCH[2]} in
            m) echo $((n * 60)) ;;
            h) echo $((n * 3600)) ;;
            d) echo $((n * 86400)) ;;
            *) echo "$n" ;;
        esac
    else
        return 1
    fi
}

# Sleep in the background so SIGTERM from `docker stop` is handled right away.
pause() {
    sleep "$1" &
    wait $! || true
}

trap 'log info "Stopping"; exit 0' TERM INT

mkdir -p "$BACKUP_STATE_DIR" "$WORK_DIR" "$(dirname "$BACKUP_LOG_FILE")"

interval=$(to_seconds "$BACKUP_INTERVAL") || { log error "Invalid BACKUP_INTERVAL: $BACKUP_INTERVAL"; exit 1; }
retry=$(to_seconds "$BACKUP_RETRY_INTERVAL") || { log error "Invalid BACKUP_RETRY_INTERVAL: $BACKUP_RETRY_INTERVAL"; exit 1; }
[ "$interval" -gt 0 ] || { log error "BACKUP_INTERVAL must be greater than zero"; exit 1; }
[ "$retry" -le "$interval" ] || retry=$interval
echo "$interval" > "$BACKUP_STATE_DIR/interval"
# Kept across container recreation (state dir is a volume), so redeploys don't
# reset the healthcheck's grace period.
[ -s "$BACKUP_STATE_DIR/started" ] || date +%s > "$BACKUP_STATE_DIR/started"

# Not configured: stay up (so `restart` doesn't loop) but report it, and the
# healthcheck turns unhealthy once the first interval passes without a backup.
missing=()
[ -n "$BACKUP_S3_BUCKET" ] || missing+=(BACKUP_S3_BUCKET)
[ -n "${BACKUP_DATABASE_URL:-}" ] || missing+=(BACKUP_DATABASE_URL)
[ -n "${AWS_ACCESS_KEY_ID:-}" ] || missing+=(BACKUP_S3_ACCESS_KEY_ID)
[ -n "${AWS_SECRET_ACCESS_KEY:-}" ] || missing+=(BACKUP_S3_SECRET_ACCESS_KEY)
if [ ${#missing[@]} -gt 0 ]; then
    log error "Backups disabled, missing configuration: ${missing[*]}"
    while true; do pause 86400; done
fi

age_args=()
for recipient in ${BACKUP_AGE_RECIPIENTS//,/ }; do
    age_args+=(-r "$recipient")
done
if [ ${#age_args[@]} -eq 0 ]; then
    log warn "BACKUP_AGE_RECIPIENTS not set: backups are uploaded unencrypted"
fi

# One PutObject per file, with Content-MD5: PutObject is the only permission the
# key needs, and buckets with default Object Lock retention reject uploads
# without an MD5. Single-request uploads are limited to 5 GB per file.
put() {
    local src=$1 key=$2 md5
    md5=$(openssl dgst -md5 -binary "$src" | base64)
    aws --endpoint-url "$BACKUP_S3_ENDPOINT" --region "$BACKUP_S3_REGION" s3api put-object \
        --bucket "$BACKUP_S3_BUCKET" --key "$key" --body "$src" --content-md5 "$md5" >/dev/null
}

run_backup() {
    local started output dump file key
    started=$(date +%s)
    rm -rf "${WORK_DIR:?}"/*

    if ! output=$(BACKUP_DIR="$WORK_DIR" BACKUP_KEEP=1 BACKUP_ENV_FILE=/dev/null backup-db.sh 2>&1); then
        echo "$output"
        log error "Backup failed: $(tail -n 3 <<< "$output" | tr '\n' ' ')"
        return 1
    fi
    echo "$output"

    dump=$(ls -1 "$WORK_DIR"/*.dump)
    file=$dump
    if [ ${#age_args[@]} -gt 0 ]; then
        if ! age "${age_args[@]}" -o "$dump.age" "$dump"; then
            log error "Backup failed: encryption error"
            return 1
        fi
        rm -f "$dump"
        file="$dump.age"
    fi
    (cd "$WORK_DIR" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256")

    key="${BACKUP_S3_PREFIX:+$BACKUP_S3_PREFIX/}$(date -u +%Y/%m)/$(basename "$file")"
    # Checksum first: if the dump upload then fails, only the tiny checksum is
    # orphaned (Object Lock keeps whatever was uploaded until it expires).
    if ! put "$file.sha256" "$key.sha256" || ! put "$file" "$key"; then
        log error "Backup failed: upload to s3://$BACKUP_S3_BUCKET/$key failed"
        return 1
    fi

    log info "Backup uploaded: s3://$BACKUP_S3_BUCKET/$key ($(du -h "$file" | cut -f1), $(($(date +%s) - started))s)"
    rm -rf "${WORK_DIR:?}"/*
    date +%s > "$BACKUP_STATE_DIR/last_success"
}

log info "Backup scheduler started: every $BACKUP_INTERVAL to s3://$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX via $BACKUP_S3_ENDPOINT"

if [ "$BACKUP_ON_START" != "true" ]; then
    pause "$interval"
fi

while true; do
    cycle_start=$(date +%s)
    if run_backup; then
        wait_for=$((interval - ($(date +%s) - cycle_start)))
    else
        wait_for=$retry
        log info "Retrying in $BACKUP_RETRY_INTERVAL"
    fi
    [ "$wait_for" -gt 0 ] || wait_for=1
    pause "$wait_for"
done
