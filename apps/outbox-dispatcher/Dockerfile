FROM node:22-alpine AS base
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

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 dispatcher

COPY --from=installer --chown=dispatcher:nodejs /app/apps/outbox-dispatcher/dist ./dist
COPY --from=installer --chown=dispatcher:nodejs /app/node_modules ./node_modules
COPY --from=installer --chown=dispatcher:nodejs /app/apps/outbox-dispatcher/package.json ./package.json

USER dispatcher
CMD ["node", "dist/index.js"]
