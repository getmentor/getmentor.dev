#!/bin/bash
set -e

# GetMentor Production Rollback Script
# Quickly rollback to a previous deployment

# shellcheck source=scripts/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/scripts/common.sh"

usage() {
    echo "Usage: $0 [TAG] [OPTIONS]"
    echo ""
    echo "TAG is the image tag (commit SHA) to roll back to; prompted for if omitted."
    echo ""
    echo "Options:"
    echo "  --frontend-only    Roll back only frontend (keep current backend)"
    echo "  --backend-only     Roll back only backend (keep current frontend)"
    echo "  -h, --help         Show this help message"
    echo ""
    echo "Database migrations are not reverted."
}

TARGET_TAG=""
ROLLBACK_FRONTEND=true
ROLLBACK_BACKEND=true

while [[ $# -gt 0 ]]; do
    case $1 in
        --frontend-only)
            ROLLBACK_BACKEND=false
            shift
            ;;
        --backend-only)
            ROLLBACK_FRONTEND=false
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        -*)
            echo -e "${RED}Unknown option: $1${NC}"
            usage
            exit 1
            ;;
        *)
            if [ -n "$TARGET_TAG" ]; then
                echo -e "${RED}❌ Error: more than one tag given${NC}"
                exit 1
            fi
            TARGET_TAG="$1"
            shift
            ;;
    esac
done

if [ "$ROLLBACK_FRONTEND" = false ] && [ "$ROLLBACK_BACKEND" = false ]; then
    echo -e "${RED}❌ Error: --frontend-only and --backend-only are mutually exclusive${NC}"
    exit 1
fi

load_env_production
require_vars YANDEX_SA_KEY_FILE VM_SSH_HOST VM_SSH_USER VM_SSH_KEY_FILE
require_file "Yandex service account key file" "$YANDEX_SA_KEY_FILE"
require_file "SSH key file" "$VM_SSH_KEY_FILE"

_VM_SSH_HOST="$VM_SSH_HOST"
_VM_SSH_USER="$VM_SSH_USER"
_VM_SSH_KEY_FILE="$VM_SSH_KEY_FILE"

echo -e "${YELLOW}🔄 GetMentor Production Rollback${NC}"
echo "================================"
echo ""

if [ -z "$TARGET_TAG" ]; then
    read -p "$(echo -e "${BLUE}Enter image tag to rollback to (commit SHA):${NC} ")" -r TARGET_TAG
    echo ""
fi

if [ -z "$TARGET_TAG" ]; then
    echo -e "${RED}❌ Error: No target tag specified${NC}"
    exit 1
fi
if [[ ! $TARGET_TAG =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]]; then
    echo -e "${RED}❌ Error: '$TARGET_TAG' is not a valid image tag${NC}"
    exit 1
fi

FRONTEND_TAG="$TARGET_TAG"
BACKEND_TAG="$TARGET_TAG"
[ "$ROLLBACK_FRONTEND" = true ] || FRONTEND_TAG="-"
[ "$ROLLBACK_BACKEND" = true ] || BACKEND_TAG="-"

echo "Target tag: $TARGET_TAG"
echo "Frontend: $([ "$ROLLBACK_FRONTEND" = true ] && echo "roll back" || echo "keep current")"
echo "Backend: $([ "$ROLLBACK_BACKEND" = true ] && echo "roll back" || echo "keep current")"
echo "VM: $_VM_SSH_USER@$_VM_SSH_HOST"
echo ""

# Confirmation
read -p "$(echo -e "${RED}⚠️  Are you sure you want to rollback? (yes/no):${NC} ")" -r
echo
if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo -e "${YELLOW}Rollback cancelled${NC}"
    exit 0
fi

echo -e "${BLUE}🔄 Executing rollback...${NC}"

if vm_run set-image-tags.sh "$FRONTEND_TAG" "$BACKEND_TAG" &&
    vm_run rollout.sh rollback "$(encode_file "$YANDEX_SA_KEY_FILE")"; then
    echo -e "${GREEN}✅ Rollback completed successfully!${NC}"
    echo ""
    echo "Rolled back to: $TARGET_TAG"
    if [ -n "$DOMAIN" ]; then
        echo "Verify at: https://$DOMAIN"
    fi
else
    echo -e "${RED}❌ Rollback failed!${NC}"
    echo -e "${YELLOW}💡 Manual intervention may be required${NC}"
    exit 1
fi
