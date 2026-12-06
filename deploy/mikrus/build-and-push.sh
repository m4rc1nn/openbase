#!/usr/bin/env bash
set -euo pipefail

MIKRUS_HOST="${MIKRUS_HOST:-root@jeff298.mikrus.xyz}"
MIKRUS_PORT="${MIKRUS_PORT:-10298}"
REMOTE_DIR="${REMOTE_DIR:-/opt/openbase}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

echo "Building linux/amd64 production images locally..."
docker buildx build --platform linux/amd64 --load -f apps/api/Dockerfile -t openbase-api:prod .
docker buildx build --platform linux/amd64 --load -f apps/web/Dockerfile -t openbase-web:prod .
docker buildx build --platform linux/amd64 --load -f apps/outbox-dispatcher/Dockerfile -t openbase-outbox-dispatcher:prod .
docker buildx build --platform linux/amd64 --load -f apps/temporal-worker/Dockerfile -t openbase-temporal-worker:prod .

echo "Preparing remote directory $REMOTE_DIR on $MIKRUS_HOST..."
ssh -p "$MIKRUS_PORT" "$MIKRUS_HOST" "mkdir -p '$REMOTE_DIR'"

echo "Copying docker-compose.yml and .env.example..."
scp -P "$MIKRUS_PORT" deploy/mikrus/docker-compose.yml deploy/mikrus/.env.example "$MIKRUS_HOST:$REMOTE_DIR/"

echo "Streaming compressed images to $MIKRUS_HOST (this may take a few minutes)..."
docker save \
  openbase-api:prod \
  openbase-web:prod \
  openbase-outbox-dispatcher:prod \
  openbase-temporal-worker:prod \
  | gzip \
  | ssh -p "$MIKRUS_PORT" "$MIKRUS_HOST" "gunzip | docker load"

echo "Done. Next on the VPS:"
echo "  1. Create $REMOTE_DIR/.env from $REMOTE_DIR/.env.example"
echo "  2. Run: cd $REMOTE_DIR && docker compose up -d"
