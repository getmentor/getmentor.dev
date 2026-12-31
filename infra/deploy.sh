#!/bin/bash
set -e

# GetMentor Production Deployment Script
# Deploys from local machine to production VM on Yandex Cloud

# shellcheck source=scripts/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/scripts/common.sh"

# Default flags - build both by default
BUILD_FRONTEND=true
BUILD_BACKEND=true

STAGING=false

# Parse command line arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        --frontend-only)
            BUILD_FRONTEND=true
            BUILD_BACKEND=false
            shift
            ;;
        --backend-only)
            BUILD_FRONTEND=false
            BUILD_BACKEND=true
            shift
            ;;
        --skip-frontend)
            BUILD_FRONTEND=false
            shift
            ;;
        --skip-backend)
            BUILD_BACKEND=false
            shift
            ;;
        --staging)
            STAGING=true
            shift
            ;;
        -h|--help)
            echo "Usage: $0 [OPTIONS]"
            echo ""
            echo "Options:"
            echo "  --frontend-only    Build and push only frontend (keep current backend)"
            echo "  --backend-only     Build and push only backend (keep current frontend)"
            echo "  --skip-frontend    Skip frontend build (keep current frontend)"
            echo "  --skip-backend     Skip backend build (keep current backend)"
            echo "  --staging          Deploy to staging VM"
            echo "  -h, --help         Show this help message"
            echo ""
            echo "By default, both frontend and backend are built and pushed."
            echo "When skipping a build, the currently deployed image tag will be preserved."
            exit 0
            ;;
        *)
            echo -e "${RED}Unknown option: $1${NC}"
            echo "Use --help for usage information"
            exit 1
            ;;
    esac
done

# Validate that at least one service is being built
if [ "$BUILD_FRONTEND" = false ] && [ "$BUILD_BACKEND" = false ]; then
    echo -e "${RED}❌ Error: Cannot skip both frontend and backend builds${NC}"
    echo "At least one service must be built. Use --help for usage information."
    exit 1
fi

# Images are tagged with the monorepo commit and the infra files are shipped from
# it, so a git checkout is required
if ! GIT_TAG=$(git -C "$REPO_ROOT" rev-parse --short HEAD); then
    echo -e "${RED}❌ Error: $REPO_ROOT is not a git checkout${NC}"
    exit 1
fi

source "$INFRA_DIR/version"
load_env_production

# Validate required variables
REQUIRED_VARS=(
    "YANDEX_REGISTRY_ID"
    "YANDEX_SA_KEY_FILE"
    "VM_SSH_HOST"
    "VM_SSH_USER"
    "VM_SSH_KEY_FILE"
)

if [ "$STAGING" = true ]; then
    REQUIRED_VARS=(
        "YANDEX_REGISTRY_ID"
        "YANDEX_SA_KEY_FILE"
        "VM_SSH_HOST_STAGING"
        "VM_SSH_USER_STAGING"
        "VM_SSH_KEY_FILE_STAGING"
    )
fi

_VM_SSH_HOST="$VM_SSH_HOST"
_VM_SSH_USER="$VM_SSH_USER"
_VM_SSH_KEY_FILE="$VM_SSH_KEY_FILE"

if [ "$STAGING" = true ]; then
    _VM_SSH_HOST="$VM_SSH_HOST_STAGING"
    _VM_SSH_USER="$VM_SSH_USER_STAGING"
    _VM_SSH_KEY_FILE="$VM_SSH_KEY_FILE_STAGING"

    echo -e "${YELLOW}⚠️  Deploying to STAGING environment at $_VM_SSH_HOST${NC}"
fi

require_vars "${REQUIRED_VARS[@]}"
require_file "Yandex service account key file" "$YANDEX_SA_KEY_FILE"
require_file "SSH key file" "$_VM_SSH_KEY_FILE"

FRONTEND_IMAGE="$REGISTRY/$YANDEX_REGISTRY_ID/getmentor-frontend"
BACKEND_IMAGE="$REGISTRY/$YANDEX_REGISTRY_ID/getmentor-backend"

echo -e "${GREEN}🚀 GetMentor Production Deployment${NC}"
echo "=================================="
echo ""
echo "Registry: $REGISTRY/$YANDEX_REGISTRY_ID"
echo "VM: $_VM_SSH_USER@$_VM_SSH_HOST"
echo ""
echo "Build configuration:"
if [ "$BUILD_FRONTEND" = true ]; then
    echo -e "  • Frontend: BUILD NEW (${BLUE}$GIT_TAG${NC})"
else
    echo -e "  • Frontend: ${YELLOW}SKIP (keep current)${NC}"
fi
if [ "$BUILD_BACKEND" = true ]; then
    echo -e "  • Backend: BUILD NEW (${BLUE}$GIT_TAG${NC})"
else
    echo -e "  • Backend: ${YELLOW}SKIP (keep current)${NC}"
fi
echo ""

# Images are built from the working tree, infra files are taken from the commit
if [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
    echo -e "${YELLOW}⚠️  Uncommitted changes: they will be built into the images but tagged $GIT_TAG,${NC}"
    echo -e "${YELLOW}   and uncommitted changes under infra/ will NOT be deployed${NC}"
    echo ""
fi

# Confirmation prompt
read -p "$(echo -e ${YELLOW}Do you want to proceed with deployment? \(yes/no\):${NC} )" -r
echo
if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo -e "${YELLOW}Deployment cancelled${NC}"
    exit 0
fi

# Step 1: Login to Yandex Container Registry
echo -e "${BLUE}🔑 Step 1/8: Logging in to Yandex Container Registry...${NC}"
cat "$YANDEX_SA_KEY_FILE" | docker login \
    --username json_key \
    --password-stdin \
    $REGISTRY

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Failed to login to Yandex Container Registry${NC}"
    exit 1
fi
echo -e "${GREEN}✅ Logged in successfully${NC}"
echo ""

# Step 2: Build Frontend Image
if [ "$BUILD_FRONTEND" = true ]; then
    echo -e "${BLUE}🏗️  Step 2/8: Building frontend image...${NC}"
    # Load production build args
    NEXT_PUBLIC_GO_API_URL="${NEXT_PUBLIC_GO_API_URL:-http://backend:8081}"
    NEXT_PUBLIC_AZURE_STORAGE_DOMAIN="${NEXT_PUBLIC_AZURE_STORAGE_DOMAIN:-getmentor.blob.core.windows.net}"
    NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT="${NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT:-storage.yandexcloud.net}"
    NEXT_PUBLIC_YANDEX_STORAGE_BUCKET="${NEXT_PUBLIC_YANDEX_STORAGE_BUCKET:-mentor-images}"
    NEXT_PUBLIC_CDN_ENDPOINT="${NEXT_PUBLIC_CDN_ENDPOINT:-cdn.getmentor.dev}"
    NEXT_PUBLIC_O11Y_EXPORTER_ENDPOINT="${NEXT_PUBLIC_O11Y_EXPORTER_ENDPOINT:-http://alloy:4318}"
    NEXT_PUBLIC_O11Y_FE_SERVICE_NAME="${NEXT_PUBLIC_O11Y_FE_SERVICE_NAME:-getmentor-frontend}"
    NEXT_PUBLIC_O11Y_SERVICE_NAMESPACE="${NEXT_PUBLIC_O11Y_SERVICE_NAMESPACE:-getmentor-frontend}"
    NEXT_PUBLIC_O11Y_FE_SERVICE_VERSION="${NEXT_PUBLIC_O11Y_FE_SERVICE_VERSION:-1.0.0}"
    NEXT_PUBLIC_FARO_APP_NAME="${NEXT_PUBLIC_FARO_APP_NAME:-getmentor-frontend}"
    NEXT_PUBLIC_FARO_SAMPLE_RATE="${NEXT_PUBLIC_FARO_SAMPLE_RATE:-0.5}"
    NEXT_PUBLIC_APP_ENV="${NEXT_PUBLIC_APP_ENV:-production}"
    NEXT_PUBLIC_ANALYTICS_PROVIDER="${NEXT_PUBLIC_ANALYTICS_PROVIDER:-posthog}"
    NEXT_PUBLIC_ANALYTICS_EVENT_VERSION="${NEXT_PUBLIC_ANALYTICS_EVENT_VERSION:-v1}"

    BUILD_ARGS=()
    for name in \
        NEXT_PUBLIC_GO_API_URL \
        NEXT_PUBLIC_AZURE_STORAGE_DOMAIN \
        NEXT_PUBLIC_RECAPTCHA_V2_SITE_KEY \
        NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT \
        NEXT_PUBLIC_YANDEX_STORAGE_BUCKET \
        NEXT_PUBLIC_CDN_ENDPOINT \
        NEXT_PUBLIC_O11Y_EXPORTER_ENDPOINT \
        NEXT_PUBLIC_O11Y_FE_SERVICE_NAME \
        NEXT_PUBLIC_O11Y_SERVICE_NAMESPACE \
        NEXT_PUBLIC_O11Y_FE_SERVICE_VERSION \
        NEXT_PUBLIC_FARO_APP_NAME \
        NEXT_PUBLIC_FARO_COLLECTOR_URL \
        NEXT_PUBLIC_FARO_SAMPLE_RATE \
        NEXT_PUBLIC_POSTHOG_KEY \
        NEXT_PUBLIC_POSTHOG_HOST \
        POSTHOG_PERSONAL_API_KEY \
        POSTHOG_PROJECT_ID \
        FARO_API_ENDPOINT \
        FARO_APP_ID \
        FARO_STACK_ID \
        FARO_API_KEY \
        NEXT_PUBLIC_APP_ENV \
        NEXT_PUBLIC_ANALYTICS_PROVIDER \
        NEXT_PUBLIC_ANALYTICS_EVENT_VERSION; do
        BUILD_ARGS+=(--build-arg "$name=${!name}")
    done

    docker build \
        --platform linux/amd64 \
        "${BUILD_ARGS[@]}" \
        -t "$FRONTEND_IMAGE:$GIT_TAG" \
        "$WEB_DIR"

    if [ $? -ne 0 ]; then
        echo -e "${RED}❌ Failed to build frontend image${NC}"
        exit 1
    fi
    echo -e "${GREEN}✅ Frontend image built${NC}"
    echo ""
else
    echo -e "${YELLOW}⏭️  Step 2/8: Skipping frontend build${NC}"
    echo ""
fi

# Step 3: Build Backend Image
if [ "$BUILD_BACKEND" = true ]; then
    echo -e "${BLUE}🏗️  Step 3/8: Building backend image...${NC}"
    docker build \
        --platform linux/amd64 \
        -t "$BACKEND_IMAGE:$GIT_TAG" \
        "$API_DIR"

    if [ $? -ne 0 ]; then
        echo -e "${RED}❌ Failed to build backend image${NC}"
        exit 1
    fi
    echo -e "${GREEN}✅ Backend image built${NC}"
    echo ""
else
    echo -e "${YELLOW}⏭️  Step 3/8: Skipping backend build${NC}"
    echo ""
fi

# Step 4: Fetch current image tags from remote (if needed)
if [ "$BUILD_FRONTEND" = false ] || [ "$BUILD_BACKEND" = false ]; then
    echo -e "${BLUE}📡 Step 4/8: Fetching current image tags from production...${NC}"
    REMOTE_ENV=$(vm_ssh "cat $REMOTE_DIR/.env 2>/dev/null || echo ''")

    if [ -n "$REMOTE_ENV" ]; then
        CURRENT_FRONTEND_TAG=$(echo "$REMOTE_ENV" | grep "^FRONTEND_IMAGE_TAG=" | cut -d'=' -f2)
        CURRENT_BACKEND_TAG=$(echo "$REMOTE_ENV" | grep "^BACKEND_IMAGE_TAG=" | cut -d'=' -f2)
        # Fallback to IMAGE_TAG if separate tags don't exist (backward compatibility)
        if [ -z "$CURRENT_FRONTEND_TAG" ] || [ -z "$CURRENT_BACKEND_TAG" ]; then
            CURRENT_IMAGE_TAG=$(echo "$REMOTE_ENV" | grep "^IMAGE_TAG=" | cut -d'=' -f2)
            CURRENT_FRONTEND_TAG="${CURRENT_FRONTEND_TAG:-$CURRENT_IMAGE_TAG}"
            CURRENT_BACKEND_TAG="${CURRENT_BACKEND_TAG:-$CURRENT_IMAGE_TAG}"
        fi
        echo -e "${GREEN}✅ Current production tags:${NC}"
        echo "  • Frontend: $CURRENT_FRONTEND_TAG"
        echo "  • Backend: $CURRENT_BACKEND_TAG"
    else
        echo -e "${RED}❌ Failed to fetch current tags from production${NC}"
        echo "Cannot skip builds without knowing current deployed versions"
        exit 1
    fi
    echo ""
fi

# Step 5: Push Images
echo -e "${BLUE}📤 Step 5/8: Pushing images to registry...${NC}"

if [ "$BUILD_FRONTEND" = true ]; then
    echo "Pushing frontend ($GIT_TAG)..."
    docker push "$FRONTEND_IMAGE:$GIT_TAG"
    if [ $? -ne 0 ]; then
        echo -e "${RED}❌ Failed to push frontend image${NC}"
        exit 1
    fi
    FRONTEND_IMAGE_TAG="$GIT_TAG"
else
    echo -e "${YELLOW}Skipping frontend push (keeping current: $CURRENT_FRONTEND_TAG)${NC}"
    FRONTEND_IMAGE_TAG="$CURRENT_FRONTEND_TAG"
fi

if [ "$BUILD_BACKEND" = true ]; then
    echo "Pushing backend ($GIT_TAG)..."
    docker push "$BACKEND_IMAGE:$GIT_TAG"
    if [ $? -ne 0 ]; then
        echo -e "${RED}❌ Failed to push backend image${NC}"
        exit 1
    fi
    BACKEND_IMAGE_TAG="$GIT_TAG"
else
    echo -e "${YELLOW}Skipping backend push (keeping current: $CURRENT_BACKEND_TAG)${NC}"
    BACKEND_IMAGE_TAG="$CURRENT_BACKEND_TAG"
fi

echo -e "${GREEN}✅ Images pushed successfully${NC}"
echo ""

# Step 6: Upload infra files and runtime environment variables
echo -e "${BLUE}🔐 Step 6/8: Uploading infra files and environment variables...${NC}"

echo "Uploading ${VM_FILES[*]} from commit $GIT_TAG..."
if ! upload_infra_files; then
    echo -e "${RED}❌ Failed to upload infra files${NC}"
    exit 1
fi

# Create temporary env file with image tags
TEMP_ENV_FILE=$(mktemp)

# Copy .env.production and set image tags
cp "$ENV_PRODUCTION_FILE" "$TEMP_ENV_FILE"
echo "" >> "$TEMP_ENV_FILE"
echo "# Auto-generated by deployment script" >> "$TEMP_ENV_FILE"
echo "FRONTEND_IMAGE_TAG=$FRONTEND_IMAGE_TAG" >> "$TEMP_ENV_FILE"
echo "BACKEND_IMAGE_TAG=$BACKEND_IMAGE_TAG" >> "$TEMP_ENV_FILE"

# Keep the current .env for automatic rollback (must happen before the upload)
vm_ssh "cd $REMOTE_DIR && if [ -f .env ]; then cp .env .env.backup && chmod 600 .env.backup; fi"

# Upload to VM
echo "Uploading .env file to production VM..."
if ! scp -i "$_VM_SSH_KEY_FILE" \
    -o StrictHostKeyChecking=no \
    "$TEMP_ENV_FILE" \
    "$_VM_SSH_USER@$_VM_SSH_HOST:$REMOTE_DIR/.env"; then
    echo -e "${RED}❌ Failed to upload environment file${NC}"
    exit 1
fi

# Set proper permissions on remote .env file
vm_ssh "chmod 600 $REMOTE_DIR/.env"

echo -e "${GREEN}✅ Environment variables uploaded securely${NC}"
echo ""

# Step 6b: Create Alloy database observability secrets on the VM
# The DSN is extracted from the already-uploaded .env file on the remote machine
# so that the password never appears as a command-line argument.
POSTGRES_OBS_DSN_LOCAL=$(grep "^POSTGRES_OBS_DSN=" "$ENV_PRODUCTION_FILE" | cut -d'=' -f2-)
if [ -n "$POSTGRES_OBS_DSN_LOCAL" ]; then
    echo -e "${BLUE}🔐 Step 6b: Creating Alloy database observability secrets...${NC}"

    if ! vm_run alloy-secrets.sh; then
        echo -e "${YELLOW}⚠️  Failed to create Alloy database secrets (non-fatal, observability only)${NC}"
    else
        echo -e "${GREEN}✅ Alloy database observability secrets created${NC}"
    fi
    echo ""
else
    echo -e "${YELLOW}⚠️  POSTGRES_OBS_DSN not set in .env.production – skipping Alloy database secrets${NC}"
    echo ""
fi

# Step 7: Deploy to Production VM
echo -e "${BLUE}🚢 Step 7/8: Deploying to production VM...${NC}"
if ! vm_run rollout.sh deploy "$(encode_file "$YANDEX_SA_KEY_FILE")"; then
    echo -e "${RED}❌ Deployment failed!${NC}"
    echo -e "${YELLOW}💡 Check the logs above for details${NC}"
    exit 1
fi

echo -e "${GREEN}✅ Deployment successful${NC}"
echo ""

# Step 8: Verify public endpoint
echo -e "${BLUE}🔍 Step 8/8: Verifying public endpoint...${NC}"
sleep 10

if [ -n "$DOMAIN" ]; then
    HTTP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "https://$DOMAIN/api/healthcheck" || echo "000")

    if [ "$HTTP_STATUS" = "200" ]; then
        echo -e "${GREEN}✅ Public health check passed (HTTP $HTTP_STATUS)${NC}"
    else
        echo -e "${YELLOW}⚠️  Public health check returned HTTP $HTTP_STATUS${NC}"
        echo -e "${YELLOW}This might be expected if DNS/SSL is still propagating${NC}"
    fi
else
    echo -e "${YELLOW}⚠️  DOMAIN not set, skipping public health check${NC}"
fi

echo ""
echo -e "${GREEN}════════════════════════════════════════${NC}"
echo -e "${GREEN}✨ Deployment completed successfully! ✨${NC}"
echo -e "${GREEN}════════════════════════════════════════${NC}"
echo ""
echo "📋 Deployment Summary:"
echo "  • Frontend: $FRONTEND_IMAGE:$FRONTEND_IMAGE_TAG"
echo "  • Backend: $BACKEND_IMAGE:$BACKEND_IMAGE_TAG"
if [ -n "$DOMAIN" ]; then
    echo "  • URL: https://$DOMAIN"
fi
echo ""
echo "🔗 Next steps:"
echo "  1. Monitor application at https://$DOMAIN"
echo "  2. Check Grafana dashboards for metrics"
echo "  3. Verify logs in Grafana Loki"
echo ""
