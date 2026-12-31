#!/bin/bash
#
# Runs migrations and starts the given API image against a local PostgreSQL,
# then checks the healthcheck and metrics endpoints. Used by CI.
#
# Usage: ./scripts/smoke-test-image.sh IMAGE
#
# Requires PostgreSQL on localhost:5432 (override with DATABASE_URL) and a free
# port 8081. Uses host networking, so it needs a Linux Docker host.

set -e

IMAGE="${1:?Usage: $0 IMAGE}"
DATABASE_URL="${DATABASE_URL:-postgresql://getmentor:password@localhost:5432/getmentor?sslmode=disable}"
CONTAINER="getmentor-api-smoke-test"

ENV_ARGS=(
    -e APP_ENV=development
    -e DATABASE_URL="$DATABASE_URL"
    -e BASE_URL=http://localhost:3000
    -e ALLOWED_CORS_ORIGINS=http://localhost:3000
    -e NEXTJS_BASE_URL=http://localhost:3000
    -e NEXTJS_REVALIDATE_SECRET=test
    -e REVALIDATE_SECRET_TOKEN=test
    -e INTERNAL_MENTORS_API=test-token
    -e MENTORS_API_LIST_AUTH_TOKEN=test-token-1
    -e MENTORS_API_LIST_AUTH_TOKEN_INNO=test-token-2
    -e MENTORS_API_LIST_AUTH_TOKEN_AIKB=test-token-3
    -e RECAPTCHA_V2_SECRET_KEY=test
    -e WEBHOOK_SECRET=test
)

cleanup() {
    local code=$?
    if [ $code -ne 0 ]; then
        docker logs "$CONTAINER" 2>&1 | tail -n 50 || true
        echo "❌ Smoke test failed"
    fi
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Running migrations..."
docker run --rm --network host "${ENV_ARGS[@]}" "$IMAGE" /app/migrate

echo "Starting the API..."
docker run -d --name "$CONTAINER" --network host "${ENV_ARGS[@]}" "$IMAGE" >/dev/null

curl -fsS --retry 15 --retry-delay 2 --retry-all-errors http://localhost:8081/api/healthcheck
echo ""

METRICS=$(curl -fsS http://localhost:8081/api/metrics)
grep -qE "(http_server_|getmentor_|cache_|process_runtime_)" <<< "$METRICS"

echo "✅ Smoke test passed"
