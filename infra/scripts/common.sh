#!/bin/bash
# Shared helpers for deploy.sh, deploy-dev.sh, rollback.sh, dev.sh and
# .github/workflows/deploy.yml. Source it, don't run it.
# Must stay compatible with bash 3.2 (macOS).

# shellcheck disable=SC2034  # used by the scripts that source this file
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$INFRA_DIR/.." && pwd)"
WEB_DIR="$REPO_ROOT/web"
API_DIR="$REPO_ROOT/api"

REGISTRY="cr.yandex"
REMOTE_DIR="/opt/getmentor-infra"

# Tracked files (relative to infra/) the production VM needs
VM_FILES=(docker-compose.yml alloy backup)

# Load .env.production into the current shell.
# It may be a regular file or a named pipe (FIFO) served by a 1Password
# Environment, so test with -e/-r rather than -f, and read it exactly once into
# a private temp file ($ENV_PRODUCTION_FILE) that the rest of the script uses.
load_env_production() {
    local src="$INFRA_DIR/.env.production"
    if [ ! -e "$src" ] || [ ! -r "$src" ]; then
        echo -e "${RED}❌ Error: .env.production file not found${NC}"
        echo -e "${YELLOW}💡 Please create infra/.env.production with your production configuration${NC}"
        echo ""
        echo "Required variables:"
        echo "  - YANDEX_REGISTRY_ID"
        echo "  - YANDEX_SA_KEY_FILE (path to service account JSON key)"
        echo "  - VM_SSH_HOST"
        echo "  - VM_SSH_USER"
        echo "  - VM_SSH_KEY_FILE (path to SSH private key)"
        echo "  - DOMAIN"
        echo ""
        echo "Copy from template:"
        echo "  cp .env.production.example .env.production"
        echo "  # Then edit .env.production with your production values"
        exit 1
    fi

    ENV_PRODUCTION_FILE=$(mktemp)
    TEMP_ENV_FILE=""
    trap 'rm -f "$ENV_PRODUCTION_FILE" ${TEMP_ENV_FILE:+"$TEMP_ENV_FILE"}' EXIT
    chmod 600 "$ENV_PRODUCTION_FILE"
    if ! cat "$src" > "$ENV_PRODUCTION_FILE" || [ ! -s "$ENV_PRODUCTION_FILE" ]; then
        echo -e "${RED}❌ Error: could not read .env.production (is 1Password unlocked?)${NC}"
        exit 1
    fi

    # shellcheck disable=SC1090
    source "$ENV_PRODUCTION_FILE"
}

# require_vars NAME... - exit unless every variable is set in .env.production
require_vars() {
    local var
    for var in "$@"; do
        if [ -z "${!var}" ]; then
            echo -e "${RED}❌ Error: $var is not set in .env.production${NC}"
            exit 1
        fi
    done
}

# require_file DESCRIPTION PATH
require_file() {
    if [ ! -f "$2" ]; then
        echo -e "${RED}❌ Error: $1 not found: $2${NC}"
        exit 1
    fi
}

# vm_ssh ARGS... - ssh to the VM selected by _VM_SSH_HOST/_VM_SSH_USER/_VM_SSH_KEY_FILE
vm_ssh() {
    ssh -i "$_VM_SSH_KEY_FILE" \
        -o StrictHostKeyChecking=no \
        "$_VM_SSH_USER@$_VM_SSH_HOST" \
        "$@"
}

# vm_run SCRIPT ARGS... - run infra/remote/SCRIPT on the VM.
# ssh joins the arguments into one command line, so they must not contain
# whitespace or shell metacharacters.
vm_run() {
    local script="$1"
    shift
    vm_ssh "bash -s --" "$@" < "$INFRA_DIR/remote/$script"
}

# Send the tracked infra files of the current commit to the VM.
upload_infra_files() (
    set -o pipefail
    git -C "$REPO_ROOT" archive --format=tar HEAD:infra "${VM_FILES[@]}" |
        vm_ssh "tar -xf - -C $REMOTE_DIR"
)

# Single-line base64, so the service account key survives as an ssh argument
encode_file() {
    base64 < "$1" | tr -d '\n'
}
