#!/bin/bash

# Local development startup script for GetMentor
# This script helps developers quickly start the full stack locally

set -e

# shellcheck source=scripts/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/scripts/common.sh"
cd "$INFRA_DIR"

echo -e "${GREEN}🚀 GetMentor Local Development Environment${NC}"
echo ""

# Check if .env file exists
if [ ! -f .env ]; then
    echo -e "${YELLOW}⚠️  .env file not found!${NC}"
    echo "Creating .env from .env.example..."
    cp .env.example .env
    echo -e "${RED}⚠️  Please edit .env file and fill in your actual values!${NC}"
    echo "Run this script again after configuring .env"
    exit 1
fi

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo -e "${RED}❌ Docker is not running!${NC}"
    echo "Please start Docker Desktop and try again."
    exit 1
fi

echo -e "${GREEN}✅ Pre-flight checks passed${NC}"
echo ""

# Parse command
COMMAND=${1:-up}

case $COMMAND in
    up)
        echo "🔨 Building and starting services..."
        docker-compose -f docker-compose.yml -f docker-compose.dev.yml up --build
        ;;
    up-d)
        echo "🔨 Building and starting services in detached mode..."
        docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
        echo ""
        echo -e "${GREEN}✅ Services started!${NC}"
        echo ""
        echo "Access your services:"
        echo "  🌐 Frontend:  http://localhost:3200"
        echo "  🔧 Backend:   http://localhost:8181/api/healthcheck"
        echo "  📊 Alloy:     http://localhost:12345/metrics"
        echo ""
        echo "View logs:"
        echo "  docker-compose logs -f"
        echo "  docker-compose logs -f frontend"
        echo "  docker-compose logs -f backend"
        echo ""
        echo "Stop services:"
        echo "  ./dev.sh down"
        ;;
    down)
        echo "🛑 Stopping services..."
        docker-compose down
        echo -e "${GREEN}✅ Services stopped${NC}"
        ;;
    restart)
        echo "🔄 Restarting services..."
        docker-compose restart
        echo -e "${GREEN}✅ Services restarted${NC}"
        ;;
    logs)
        SERVICE=${2:-}
        if [ -z "$SERVICE" ]; then
            docker-compose logs -f --tail=100
        else
            docker-compose logs -f --tail=100 $SERVICE
        fi
        ;;
    ps)
        docker-compose ps
        ;;
    clean)
        echo "🧹 Cleaning up..."
        docker-compose down -v
        docker system prune -f
        echo -e "${GREEN}✅ Cleanup complete${NC}"
        ;;
    rebuild)
        echo "🔨 Rebuilding services..."
        docker-compose down
        docker-compose -f docker-compose.yml -f docker-compose.dev.yml build --no-cache
        docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d
        echo -e "${GREEN}✅ Rebuild complete${NC}"
        ;;
    health)
        echo "🏥 Checking service health..."
        echo ""
        echo "Frontend:"
        curl -s http://localhost:3200/api/healthcheck | jq '.' || echo "❌ Failed"
        echo ""
        echo "Backend:"
        curl -s http://localhost:8181/api/healthcheck | jq '.' || echo "❌ Failed"
        echo ""
        echo "PostgreSQL:"
        docker exec getmentor-postgres-dev pg_isready -U getmentor || echo "❌ Failed"
        echo ""
        echo "Alloy:"
        curl -s http://localhost:12345/metrics | grep -i alloy_build_info || echo "❌ Failed"
        ;;
    db)
        echo "🗄️  Database Information:"
        echo ""
        echo "Connection String:"
        echo "  postgresql://getmentor:password@localhost:5434/getmentor?sslmode=disable"
        echo ""
        echo "Connect with psql:"
        echo "  psql postgresql://getmentor:password@localhost:5434/getmentor"
        echo ""
        echo "Or use docker exec:"
        echo "  docker exec -it getmentor-postgres-dev psql -U getmentor"
        echo ""
        echo "Check tables:"
        echo "  docker exec -it getmentor-postgres-dev psql -U getmentor -c '\\dt'"
        ;;
    *)
        echo "Usage: ./dev.sh [command]"
        echo ""
        echo "Commands:"
        echo "  up        - Start services (attached mode, shows logs)"
        echo "  up-d      - Start services in detached mode"
        echo "  down      - Stop services"
        echo "  restart   - Restart all services"
        echo "  logs      - View logs (optionally specify service: ./dev.sh logs frontend)"
        echo "  ps        - Show service status"
        echo "  clean     - Stop services and remove volumes"
        echo "  rebuild   - Rebuild services from scratch"
        echo "  health    - Check health of all services"
        echo "  db        - Show database connection information"
        echo ""
        echo "Examples:"
        echo "  ./dev.sh up-d         # Start in background"
        echo "  ./dev.sh logs backend # View backend logs"
        echo "  ./dev.sh health       # Check if everything is running"
        echo "  ./dev.sh db           # Get database connection string"
        ;;
esac
