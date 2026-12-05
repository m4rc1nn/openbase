FROM node:24-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS builder
WORKDIR /app
RUN npm install -g turbo
COPY . .
RUN turbo prune web --docker

FROM base AS installer
WORKDIR /app
COPY --from=builder /app/out/json/ .
COPY --from=builder /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN pnpm install --frozen-lockfile

COPY --from=builder /app/out/full/ .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm run build --filter=web...

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 openbase

COPY --from=installer --chown=openbase:nodejs /app/apps/web/.next/standalone ./
COPY --from=installer --chown=openbase:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=installer --chown=openbase:nodejs /app/apps/web/public ./apps/web/public

USER openbase
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
