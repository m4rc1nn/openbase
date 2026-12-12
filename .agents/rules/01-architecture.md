# 01 - System Architecture & Monorepo Structure

## 1. High-Level Architecture Overview

OpenBase is a high-performance, self-hosted, open-source multi-channel e-commerce integration platform (BaseLinker alternative).
The system follows a modular, event-driven architecture organized within a TypeScript Turborepo.

### Core Architecture Principles:

- **TypeScript First:** 100% strict TypeScript throughout all packages, services, and frontend applications. Enforced via `typescript-eslint` strict rules (no `any`, no non-null assertions, no `as` type assertions in `src/`).
- **Fastify API & Webhook Gateway (`apps/api`):** Lightweight HTTP/REST and webhook ingestion server built on Fastify, `@fastify/type-provider-typebox` (`TypeBox` JSON Schema with `additionalProperties: false`), Helmet, CORS, Redis-backed rate limiting, and Pino structured logging with header redaction.
- **Standalone Outbox Dispatcher (`apps/outbox-dispatcher`):** Lightweight process polling PostgreSQL `outbox_events` with `FOR UPDATE SKIP LOCKED`, worker lease fencing, bounded concurrency, and jittered exponential backoff to dispatch idempotent workflows to Temporal. Never holds database transactions open across Temporal RPCs.
- **Temporal Workflow Orchestration (`apps/temporal-worker`):** All long-running, asynchronous, rate-limited, and retryable operations (order synchronization, courier label creation, stock level propagation, invoice generation) MUST be implemented as Temporal Workflows and Activities. No raw ad-hoc background cron loops in HTTP services.
- **PostgreSQL & Drizzle ORM:** PostgreSQL is the single source of truth. Drizzle ORM is used for type-safe database queries, RFC 9562 UUIDv7 primary keys, typed JSONB columns, schema definitions, and SQL-first migrations.
- **Docker Compose First:** Core infrastructure (PostgreSQL 17, password-protected Redis 7, Temporal Server, MinIO S3-compatible blob storage) starts with `docker compose up -d` (loopback-bound on `127.0.0.1` for dev; zero host ports on internal services via `docker-compose.prod.yml`, with optional low-RAM VPS tuning in `deploy/vps/docker-compose.low-ram.yml`), and every app (`api`, `web`, `outbox-dispatcher`, `temporal-worker`) ships a multi-stage `node:24-alpine` Dockerfile using `turbo prune`.

---

## 2. Monorepo Organization (Turborepo + pnpm)

```
openbase/
├── apps/
│   ├── api/                    # Fastify REST API gateway, dual JWT/API-key auth, webhook intake
│   ├── outbox-dispatcher/      # Standalone PostgreSQL transactional outbox -> Temporal dispatcher
│   ├── temporal-worker/        # Dedicated Temporal worker executing workflows & activities
│   ├── web/                    # Next.js 16 + React 19 Operator Console & WMS UI
│   └── docs/                   # Technical and API documentation portal
├── packages/
│   ├── authorization/          # Roles, explicit permission scopes, typed AuthContext helpers
│   ├── contracts/              # Strict TypeBox API schemas, DTOs, and event payloads
│   ├── database/               # Drizzle schemas, RFC 9562 UUIDv7 generator, DB client, migrations
│   ├── security/               # CredentialVault (AES-256-GCM), API key hashing, HMAC webhooks
│   ├── integrations-core/      # Connector interfaces, LRU ClientPool, RateLimiter, Registry
│   ├── integration-allegro/    # Allegro marketplace connector
│   ├── integration-inpost/     # InPost courier connector (ShipX / Paczkomaty)
│   ├── ui/                     # Shared UI components (Tailwind + React 19)
│   ├── eslint-config/          # Shared strict typescript-eslint configuration
│   └── typescript-config/      # Shared tsconfig definitions (ESNext + bundler)
├── docker-compose.yml          # Local multi-service infrastructure
└── .agents/                    # Agent rules and community skills from skills.sh
```

---

## 3. Communication Patterns

### Synchronous (REST API):

- Fastify routes validate all incoming request bodies, params, and queries using strict `TypeBox` schemas (`additionalProperties: false`) defined in `@openbase/contracts`.
- Authentication normalizes opaque SHA-256 DB-backed user sessions (`x-openbase-session` / `HttpOnly` cookie), stateless external-IdP JWTs (`RS256`/`EdDSA`), and SHA-256 hashed machine-to-machine API keys into a single `request.auth` (`AuthContext`). Tenant ownership is always derived exclusively from `request.auth.accountId`.

### Asynchronous (Outbox + Temporal Workflows):

- State mutations and verified inbound webhooks atomically write domain changes and an `outbox_events` record within the same PostgreSQL transaction.
- `apps/outbox-dispatcher` claims pending events with `FOR UPDATE SKIP LOCKED`, commits the lease immediately, and starts deterministic Temporal workflows with idempotent workflow IDs.
- Workflows must use deterministic execution rules (no non-deterministic clock/random side effects outside Temporal APIs; push all I/O and credential decryption to Activities).

---

## 4. Single-Command Self-Hosting (Docker Compose)

Every backend service and worker MUST have a production-ready, multi-stage `node:24-alpine` Dockerfile located in `apps/<service>/Dockerfile` using `turbo prune` and `pnpm deploy --prod`.
The root `docker-compose.yml` provides local infrastructure:

1. `postgres`: PostgreSQL 17 database.
2. `redis`: Redis 7 cache and distributed locks.
3. `temporal`: Temporal server container + UI (`localhost:8233`).
4. `minio`: S3-compatible storage (`localhost:9000` / console `localhost:9001`) for shipping waybills (PDF/ZPL) and invoices.
