#!/bin/bash
set -e

# GetMentor Local Development Deployment Script
# Builds and deploys the full stack locally for development/testing

# shellcheck source=scripts/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/scripts/common.sh"

echo -e "${GREEN}🚀 GetMentor Local Development Deployment${NC}"
echo "============================================"
echo ""

# Step 1: Pre-flight checks
echo -e "${BLUE}✓ Step 1/8: Running pre-flight checks...${NC}"

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo -e "${RED}❌ Docker is not running!${NC}"
    echo "Please start Docker Desktop and try again."
    exit 1
fi
echo -e "${GREEN}  • Docker is running${NC}"

# Check if .env file exists
if [ ! -f "$INFRA_DIR/.env" ]; then
    echo -e "${YELLOW}⚠️  .env file not found!${NC}"
    echo "Creating .env from .env.example..."
    cp "$INFRA_DIR/.env.example" "$INFRA_DIR/.env"
    echo -e "${RED}⚠️  Please edit .env file and fill in your actual values!${NC}"
    echo "Run this script again after configuring .env"
    exit 1
fi
echo -e "${GREEN}  • .env file exists${NC}"

echo -e "${GREEN}✅ All pre-flight checks passed${NC}"
echo ""

# Step 2: Load version and configuration
echo -e "${BLUE}📋 Step 2/8: Loading configuration...${NC}"

# Load version
if [ -f "$INFRA_DIR/version" ]; then
    source "$INFRA_DIR/version"
    echo -e "${GREEN}  • App version: ${APP_VERSION}${NC}"
else
    APP_VERSION="dev"
    echo -e "${YELLOW}  • Using default version: ${APP_VERSION}${NC}"
fi

# Generate image tag for local deployment
IMAGE_TAG="local-$(date +%Y%m%d-%H%M%S)"
echo -e "${GREEN}  • Image tag: ${IMAGE_TAG}${NC}"

echo ""

# Step 3: Build Frontend Image
echo -e "${BLUE}🏗️  Step 3/8: Building frontend image...${NC}"
# The deps stage only installs dependencies: the source is mounted and `yarn dev`
# gets its configuration at runtime, so no build args are needed here
docker build \
    --target deps \
    -t getmentor-frontend:dev \
    -t getmentor-frontend:$IMAGE_TAG \
    "$WEB_DIR"

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Failed to build frontend image${NC}"
    exit 1
fi
echo -e "${GREEN}✅ Frontend image built successfully${NC}"
echo ""

# Step 4: Build Backend Image
echo -e "${BLUE}🏗️  Step 4/8: Building backend image...${NC}"
docker build \
    --target runner \
    -t getmentor-backend:dev \
    -t getmentor-backend:$IMAGE_TAG \
    "$API_DIR"

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Failed to build backend image${NC}"
    exit 1
fi
echo -e "${GREEN}✅ Backend image built successfully${NC}"
echo ""

# Step 5: Deploy with Docker Compose
echo -e "${BLUE}🚢 Step 5/8: Starting services...${NC}"
cd "$INFRA_DIR"

# Use docker-compose with dev overrides
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Failed to start services${NC}"
    exit 1
fi
echo -e "${GREEN}✅ Services started${NC}"
echo ""

# Step 6: Wait for PostgreSQL
echo -e "${BLUE}🗄️  Step 6/8: Waiting for PostgreSQL...${NC}"
echo "Checking PostgreSQL readiness..."

POSTGRES_HEALTHY=0
for i in {1..30}; do
    echo -n "  • Checking PostgreSQL (attempt $i/30)... "
    if docker exec getmentor-postgres-dev pg_isready -U getmentor > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC}"
        POSTGRES_HEALTHY=1
        break
    else
        echo -e "${YELLOW}waiting...${NC}"
        sleep 2
    fi
done

if [ $POSTGRES_HEALTHY -eq 0 ]; then
    echo -e "${RED}❌ PostgreSQL failed to start${NC}"
    echo "Check logs: docker-compose logs postgres"
    exit 1
fi
echo -e "${GREEN}✅ PostgreSQL is ready${NC}"
echo ""

# Step 7: Database migrations
echo -e "${BLUE}📊 Step 7/8: Database migrations...${NC}"
echo "Note: Migrations run automatically when backend starts"
echo "Check backend logs if you need to verify migration status:"
echo "  docker-compose logs backend | grep -i migration"
echo -e "${GREEN}✅ Migrations will be applied on backend startup${NC}"
echo ""

# Step 8: Health checks and verification
echo -e "${BLUE}🏥 Step 8/8: Verifying deployment...${NC}"
echo "Waiting for application services to be ready..."
sleep 5

# Show service status
echo ""
echo -e "${BLUE}📊 Service Status:${NC}"
docker-compose ps
echo ""

# Check health endpoints
echo -e "${BLUE}🏥 Health Checks:${NC}"

FRONTEND_HEALTHY=0
BACKEND_HEALTHY=0

# Check frontend (with retries)
for i in {1..6}; do
    echo -n "  • Checking frontend health (attempt $i/6)... "
    if curl -f -s http://localhost:3200/api/healthcheck > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC}"
        FRONTEND_HEALTHY=1
        break
    else
        echo -e "${YELLOW}waiting...${NC}"
        sleep 5
    fi
done

if [ $FRONTEND_HEALTHY -eq 0 ]; then
    echo -e "    ${RED}✗ Frontend health check failed${NC}"
fi

# Check backend (with retries)
for i in {1..6}; do
    echo -n "  • Checking backend health (attempt $i/6)... "
    if curl -f -s http://localhost:8181/api/healthcheck > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC}"
        BACKEND_HEALTHY=1
        break
    else
        echo -e "${YELLOW}waiting...${NC}"
        sleep 5
    fi
done

if [ $BACKEND_HEALTHY -eq 0 ]; then
    echo -e "    ${RED}✗ Backend health check failed${NC}"
fi

echo ""

# Final summary
if [ $FRONTEND_HEALTHY -eq 1 ] && [ $BACKEND_HEALTHY -eq 1 ]; then
    echo -e "${GREEN}════════════════════════════════════════${NC}"
    echo -e "${GREEN}✨ Deployment completed successfully! ✨${NC}"
    echo -e "${GREEN}════════════════════════════════════════${NC}"
else
    echo -e "${YELLOW}════════════════════════════════════════${NC}"
    echo -e "${YELLOW}⚠️  Deployment completed with warnings${NC}"
    echo -e "${YELLOW}════════════════════════════════════════${NC}"
fi

echo ""
echo "📋 Deployment Summary:"
echo "  • Image Tag: $IMAGE_TAG"
echo "  • App Version: $APP_VERSION"
echo "  • Environment: development"
echo ""
echo "🌐 Access Services:"
echo "  • Frontend:  http://localhost:3200"
echo "  • Backend:   http://localhost:8181/api/healthcheck"
echo "  • Alloy:     http://localhost:12345/metrics"
echo ""
echo "🗄️  Database Connection:"
echo "  • Host:      localhost"
echo "  • Port:      5434"
echo "  • Database:  getmentor"
echo "  • User:      getmentor"
echo "  • Password:  password"
echo ""
echo "📋 Database Connection String (for data import):"
echo -e "${GREEN}postgresql://getmentor:password@localhost:5434/getmentor?sslmode=disable${NC}"
echo ""
echo "💡 Connect with psql:"
echo "  psql postgresql://getmentor:password@localhost:5434/getmentor"
echo ""
echo "📝 Useful Commands:"
echo "  • View logs:       docker-compose logs -f"
echo "  • View frontend:   docker-compose logs -f frontend"
echo "  • View backend:    docker-compose logs -f backend"
echo "  • View postgres:   docker-compose logs -f postgres"
echo "  • Stop services:   docker-compose down"
echo "  • Restart:         ./deploy-dev.sh"
echo "  • Access DB:       docker exec -it getmentor-postgres-dev psql -U getmentor"
echo ""

# Show warnings if health checks failed
if [ $FRONTEND_HEALTHY -eq 0 ] || [ $BACKEND_HEALTHY -eq 0 ]; then
    echo -e "${YELLOW}⚠️  Some services may not be healthy. Check logs:${NC}"
    echo "  docker-compose logs -f"
    echo ""
fi
