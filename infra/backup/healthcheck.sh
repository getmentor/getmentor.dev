#!/usr/bin/env bash
# Healthy while the last successful backup is no older than two intervals.
# Before the first success, the container gets one interval (+ grace) to make one.
set -euo pipefail

state="${BACKUP_STATE_DIR:-/var/lib/backup-state}"
interval=$(cat "$state/interval" 2>/dev/null || echo 86400)
now=$(date +%s)

if [ -f "$state/last_success" ]; then
    age=$((now - $(cat "$state/last_success")))
    [ "$age" -le $((interval * 2)) ] || { echo "last backup ${age}s ago"; exit 1; }
else
    started=$(cat "$state/started" 2>/dev/null || echo "$now")
    age=$((now - started))
    [ "$age" -le $((interval + 3600)) ] || { echo "no successful backup in ${age}s"; exit 1; }
fi
echo ok
