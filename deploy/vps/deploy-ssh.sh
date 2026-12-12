#!/usr/bin/env bash
set -euo pipefail

DEPLOY_HOST="${DEPLOY_HOST:-}"
DEPLOY_PORT="${DEPLOY_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/opt/openbase}"
TARGET_PLATFORM="${TARGET_PLATFORM:-linux/amd64}"
IMAGE_TAG="${IMAGE_TAG:-prod}"

if [ -z "$DEPLOY_HOST" ]; then
  echo "Usage: DEPLOY_HOST=user@your-vps.example.com [DEPLOY_PORT=22] [REMOTE_DIR=/opt/openbase] [TARGET_PLATFORM=linux/amd64] [IMAGE_TAG=prod] $0" >&2
  exit 1
fi

if [[ "$REMOTE_DIR" != /* ]] || [[ "$REMOTE_DIR" =~ [[:space:]\;\`\$] ]] || [[ "$REMOTE_DIR" == *"'"* ]]; then
  echo "Error: REMOTE_DIR must be an absolute path without spaces, quotes, or shell metacharacters." >&2
  exit 1
fi

if ! [[ "$DEPLOY_PORT" =~ ^[0-9]+$ ]] || [ "$DEPLOY_PORT" -lt 1 ] || [ "$DEPLOY_PORT" -gt 65535 ]; then
  echo "Error: DEPLOY_PORT must be an integer between 1 and 65535." >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

echo "Building ${TARGET_PLATFORM} production images locally (tag: ${IMAGE_TAG})..."
docker buildx build --platform "$TARGET_PLATFORM" --load -f apps/api/Dockerfile -t "openbase-api:${IMAGE_TAG}" .
docker buildx build --platform "$TARGET_PLATFORM" --load -f apps/web/Dockerfile -t "openbase-web:${IMAGE_TAG}" .
docker buildx build --platform "$TARGET_PLATFORM" --load -f apps/outbox-dispatcher/Dockerfile -t "openbase-outbox-dispatcher:${IMAGE_TAG}" .
docker buildx build --platform "$TARGET_PLATFORM" --load -f apps/temporal-worker/Dockerfile -t "openbase-temporal-worker:${IMAGE_TAG}" .

echo "Preparing remote directory $REMOTE_DIR on $DEPLOY_HOST..."
ssh -p "$DEPLOY_PORT" "$DEPLOY_HOST" "mkdir -p '$REMOTE_DIR'"

echo "Copying compose files and .env.example..."
scp -P "$DEPLOY_PORT" \
  docker-compose.yml \
  docker-compose.prod.yml \
  deploy/vps/docker-compose.low-ram.yml \
  deploy/vps/.env.example \
  "$DEPLOY_HOST:$REMOTE_DIR/"

echo "Streaming compressed images to $DEPLOY_HOST (this may take a few minutes)..."
docker save \
  "openbase-api:${IMAGE_TAG}" \
  "openbase-web:${IMAGE_TAG}" \
  "openbase-outbox-dispatcher:${IMAGE_TAG}" \
  "openbase-temporal-worker:${IMAGE_TAG}" \
  | gzip \
  | ssh -p "$DEPLOY_PORT" "$DEPLOY_HOST" "gunzip | docker load"

echo "Done. Next on the VPS:"
echo "  1. Create $REMOTE_DIR/.env from $REMOTE_DIR/.env.example and replace all CHANGE_ME_* values"
echo "  2. Start the stack: cd $REMOTE_DIR && docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.low-ram.yml --profile full up -d --no-build"
echo "  3. Apply database migrations (if first install or schema update) and bootstrap admin if needed"
