FROM node:24-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS builder
WORKDIR /app
RUN npm install -g turbo
COPY . .
RUN turbo prune @openbase/temporal-worker --docker

FROM base AS installer
WORKDIR /app
COPY --from=builder /app/out/json/ .
COPY --from=builder /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN pnpm install --frozen-lockfile

COPY --from=builder /app/out/full/ .
RUN pnpm run build --filter=@openbase/temporal-worker...
RUN pnpm --filter=@openbase/temporal-worker --prod deploy --legacy /app/deployed

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs --no-create-home temporal

COPY --from=installer --chown=temporal:nodejs /app/deployed ./
COPY --from=installer --chown=temporal:nodejs /app/apps/temporal-worker/dist ./dist

USER temporal
CMD ["node", "dist/worker.js"]
