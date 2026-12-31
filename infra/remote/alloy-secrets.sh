#!/bin/bash
# Runs on the VM (via vm_run in scripts/common.sh).
# Writes the Alloy database observability secrets from the uploaded .env.
set -e
SECRETS_DIR=/opt/getmentor-infra/alloy-secrets

mkdir -p "$SECRETS_DIR"
chmod 700 "$SECRETS_DIR"

# Extract DSN from the uploaded .env and write it to the secrets file
grep "^POSTGRES_OBS_DSN=" /opt/getmentor-infra/.env.new | cut -d'=' -f2- | tr -d '\n' \
    > "$SECRETS_DIR/postgres_secret_getmentor"
chmod 600 "$SECRETS_DIR/postgres_secret_getmentor"

# Download the Yandex Cloud CA certificate (only if not already present)
if [ ! -f "$SECRETS_DIR/CA.pem" ]; then
    wget -q "https://storage.yandexcloud.net/cloud-certs/CA.pem" \
        -O "$SECRETS_DIR/CA.pem"
    chmod 644 "$SECRETS_DIR/CA.pem"
    echo "Downloaded Yandex Cloud CA certificate"
fi

echo "Database observability secrets ready in $SECRETS_DIR"
