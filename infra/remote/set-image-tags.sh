#!/bin/bash
# Runs on the VM (via vm_run in scripts/common.sh).
# Usage: set-image-tags.sh FRONTEND_TAG BACKEND_TAG   ("-" keeps the current tag)
#
# Backs up .env to .env.backup and points it at the given image tags.
set -e

NEW_FRONTEND_TAG="$1"
NEW_BACKEND_TAG="$2"

cd /opt/getmentor-infra

if [ ! -f .env ]; then
    echo "❌ /opt/getmentor-infra/.env not found"
    exit 1
fi

# Per-service tag, or the legacy shared IMAGE_TAG
current_tag() {
    local tag
    tag=$(grep "^$1=" .env | tail -n 1 | cut -d'=' -f2)
    if [ -z "$tag" ]; then
        tag=$(grep "^IMAGE_TAG=" .env | tail -n 1 | cut -d'=' -f2)
    fi
    echo "$tag"
}

CURRENT_FRONTEND_TAG=$(current_tag FRONTEND_IMAGE_TAG)
CURRENT_BACKEND_TAG=$(current_tag BACKEND_IMAGE_TAG)
[ "$NEW_FRONTEND_TAG" = "-" ] && NEW_FRONTEND_TAG="$CURRENT_FRONTEND_TAG"
[ "$NEW_BACKEND_TAG" = "-" ] && NEW_BACKEND_TAG="$CURRENT_BACKEND_TAG"

if [ -z "$NEW_FRONTEND_TAG" ] || [ -z "$NEW_BACKEND_TAG" ]; then
    echo "❌ Cannot determine image tags (frontend: '$NEW_FRONTEND_TAG', backend: '$NEW_BACKEND_TAG')"
    exit 1
fi

echo "Image tags:"
echo "  • Frontend: $CURRENT_FRONTEND_TAG → $NEW_FRONTEND_TAG"
echo "  • Backend: $CURRENT_BACKEND_TAG → $NEW_BACKEND_TAG"

umask 077
cp .env .env.backup
grep -vE '^(FRONTEND|BACKEND)_IMAGE_TAG=' .env.backup > .env.new
{
    echo ""
    echo "FRONTEND_IMAGE_TAG=$NEW_FRONTEND_TAG"
    echo "BACKEND_IMAGE_TAG=$NEW_BACKEND_TAG"
} >> .env.new
mv .env.new .env
