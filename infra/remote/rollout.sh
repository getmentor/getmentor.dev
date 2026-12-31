#!/bin/bash
# Runs on the VM (via vm_run in scripts/common.sh).
# Usage: rollout.sh deploy|rollback BASE64_YANDEX_SA_KEY
#
# Callers put the new configuration in .env.new. This script saves the current
# .env as .env.backup, swaps .env.new in and starts the image tags it sets:
#   deploy   - full rollout including migrations; if it fails, .env.backup is
#              restored and the previous images are started again
#   rollback - restarts the services on older images, without migrations
set -e

MODE="$1"
ENCODED_SA_KEY="$2"

if [ "$MODE" != "deploy" ] && [ "$MODE" != "rollback" ]; then
    echo "❌ Unknown mode: '$MODE'"
    exit 1
fi

cd /opt/getmentor-infra

if [ ! -s .env.new ]; then
    echo "❌ /opt/getmentor-infra/.env.new not found"
    exit 1
fi

restore_env() {
    if [ ! -f .env.backup ]; then
        echo "❌ No backup .env file found, cannot restore the previous version!"
        return 1
    fi
    cp .env.backup .env
    echo "Restored previous .env file"
}

# Until containers are touched, an abort only has to put .env back
ENV_SWAPPED=0
CONTAINERS_TOUCHED=0
BACKUP_STOPPED=0
on_exit() {
    local code=$?
    if [ $code -ne 0 ] && [ $ENV_SWAPPED -eq 1 ] && [ $CONTAINERS_TOUCHED -eq 0 ]; then
        restore_env || true
    fi
    # `restart: unless-stopped` won't bring a stopped backup container back, and
    # plain `docker start` skips compose's depends_on check
    if [ $BACKUP_STOPPED -eq 1 ]; then
        docker start getmentor-backup >/dev/null 2>&1 || true
    fi
}
trap on_exit EXIT

check_health() {
    local ok=0
    echo "🏥 Checking health endpoints..."
    if docker exec getmentor-frontend curl -f http://localhost:3000/api/healthcheck 2>/dev/null; then
        echo "✅ Frontend health check passed"
    else
        echo "❌ Frontend health check FAILED"
        ok=1
    fi
    if docker exec getmentor-backend curl -f http://localhost:8081/api/healthcheck 2>/dev/null; then
        echo "✅ Backend health check passed"
    else
        echo "❌ Backend health check FAILED"
        ok=1
    fi
    return $ok
}

# `up --no-deps` doesn't wait for healthy containers, so poll
wait_until_healthy() {
    local attempt
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
        sleep 10
        echo "Attempt $attempt/12"
        if check_health; then
            return 0
        fi
    done
    return 1
}

# Start everything except migrate (and backup, see on_exit). An older image's
# migrate exits with an error when the database is already at a newer version,
# and backend would never start.
start_without_migrations() {
    docker-compose up -d --no-deps traefik cadvisor backend frontend alloy
}

umask 077
rm -f .env.backup # never restore a stale one
if [ -f .env ]; then
    cp .env .env.backup
fi
ENV_SWAPPED=1
mv .env.new .env

echo "🚀 Starting $MODE with:"
grep -E '^(FRONTEND|BACKEND)_IMAGE_TAG=' .env | sed 's/^/  • /'

# Log in with a fresh config.json, so a docker credential helper can't interfere
echo "🔑 Logging in to registry..."
DOCKER_CONFIG_MOVED=0
if [ -f ~/.docker/config.json ]; then
    mv ~/.docker/config.json ~/.docker/config.json.disabled
    DOCKER_CONFIG_MOVED=1
fi
if echo "$ENCODED_SA_KEY" | base64 -d | docker login \
    --username json_key \
    --password-stdin \
    cr.yandex; then
    rm -f ~/.docker/config.json.disabled
else
    if [ $DOCKER_CONFIG_MOVED -eq 1 ]; then
        mv ~/.docker/config.json.disabled ~/.docker/config.json
    fi
    echo "❌ Docker login failed"
    exit 1
fi

if [ "$MODE" = "rollback" ]; then
    echo "📦 Pulling images..."
    docker-compose pull frontend backend

    echo "🔄 Restarting services..."
    CONTAINERS_TOUCHED=1
    BACKUP_STOPPED=1 # a failed deploy may have left it stopped
    start_without_migrations

    echo "⏳ Waiting for services to start..."
    if ! wait_until_healthy; then
        docker-compose ps || true
        echo "❌ Rollback health checks failed! The replaced configuration is in .env.backup"
        exit 1
    fi
    echo "✅ Rollback successful!"
    exit 0
fi

echo "📦 Pulling new images..."
docker-compose pull

# Backup image is built on the VM from ./backup (not pushed to the registry)
echo "🔨 Building backup image..."
docker-compose build --pull backup

# Stop backups so a running pg_dump can't hold locks a migration needs;
# `up -d` restarts it once migrate has completed
BACKUP_STOPPED=1
docker-compose stop backup

# `up` also fails when migrate fails or a service never becomes healthy
echo "🔄 Restarting services..."
CONTAINERS_TOUCHED=1
DEPLOY_OK=1
docker-compose up -d || DEPLOY_OK=0

if [ $DEPLOY_OK -eq 1 ]; then
    echo "⏳ Waiting for containers to start..."
    sleep 20
fi

echo "📊 Service status:"
docker-compose ps || true

if [ $DEPLOY_OK -eq 1 ] && check_health; then
    echo "✅ Deployment complete!"
    exit 0
fi

echo "🔄 ROLLING BACK to previous version..."
if restore_env &&
    { docker-compose pull frontend backend || echo "⚠️  Pull failed, using local images"; } &&
    start_without_migrations &&
    wait_until_healthy; then
    echo "✅ Rollback successful"
else
    echo "❌ Rollback FAILED - manual intervention required!"
fi
exit 1
