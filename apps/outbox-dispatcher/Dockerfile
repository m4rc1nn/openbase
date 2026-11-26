FROM node:24-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS builder
WORKDIR /app
RUN npm install -g turbo
COPY . .
RUN turbo prune @openbase/outbox-dispatcher --docker

FROM base AS installer
WORKDIR /app
COPY --from=builder /app/out/json/ .
COPY --from=builder /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN pnpm install --frozen-lockfile

COPY --from=builder /app/out/full/ .
RUN pnpm run build --filter=@openbase/outbox-dispatcher...
RUN pnpm --filter=@openbase/outbox-dispatcher --prod deploy --legacy /app/deployed

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 dispatcher

COPY --from=installer --chown=dispatcher:nodejs /app/deployed ./
COPY --from=installer --chown=dispatcher:nodejs /app/apps/outbox-dispatcher/dist ./dist

USER dispatcher
CMD ["node", "dist/index.js"]
