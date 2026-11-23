# 01 - System Architecture & Monorepo Structure

## 1. High-Level Architecture Overview

OpenBase is a high-performance, self-hosted, open-source multi-channel e-commerce integration platform (BaseLinker alternative).
The system follows a modular microservices and event-driven architecture organized within a TypeScript Turborepo.

### Core Architecture Principles:

- **TypeScript First:** 100% TypeScript throughout all packages, services, and frontend applications. No loose JavaScript or untyped modules.
- **Fastify Microservices:** Dedicated, lightweight HTTP/REST and Webhook ingestion microservices built on Fastify. Fastify was selected for minimal overhead, schema-driven validation (`TypeBox` / JSON Schema), and built-in Pino logging.
- **Temporal Workflow Orchestration:** All long-running, asynchronous, rate-limited, and retryable operations (order synchronization, courier label creation, stock level propagation, invoice generation) MUST be implemented as Temporal Workflows and Activities. No raw ad-hoc background cron loops in web services.
- **PostgreSQL & Drizzle ORM:** PostgreSQL is the single source of truth. Drizzle ORM is used for type-safe database queries, schema definitions, and SQL-first migrations.
- **Docker Compose First:** The entire system—including PostgreSQL, Temporal Server, Redis, MinIO (S3-compatible blob storage), Fastify services, and the Next.js web application—must start with a single command: `docker compose up -d`.

---

## 2. Monorepo Organization (Turborepo + pnpm)

```
openbase/
├── apps/
│   ├── web/                    # Next.js 16 + React 19 Operator Console & WMS UI
│   ├── api-gateway/            # Fastify edge gateway (auth, routing, public API)
│   ├── order-service/          # Fastify service managing orders, statuses, items
│   ├── inventory-service/      # Fastify service for multi-warehouse stock & catalog
│   ├── integration-service/    # Fastify service for webhook intake & connector dispatch
│   └── temporal-worker/        # Dedicated Temporal worker executing workflows & activities
├── packages/
│   ├── database/               # Drizzle schemas, DB client, migrations
│   ├── contracts/              # TypeBox API schemas, DTOs, and event payloads
│   ├── integrations/           # Unified connector SDK and marketplace/courier packages
│   │   ├── core/               # Shared connector interfaces, rate limiters, token vaults
│   │   ├── allegro/            # Allegro marketplace connector
│   │   ├── inpost/             # InPost courier connector (ShipX / Paczkomaty)
│   │   ├── dpd/                # DPD courier connector
│   │   ├── dhl/                # DHL courier connector
│   │   └── fakturownia/        # Fakturownia invoicing connector
│   ├── ui/                     # Shared UI components (Tailwind + Radix/shadcn)
│   ├── eslint-config/          # Shared ESLint configuration
│   └── typescript-config/      # Shared tsconfig definitions
├── docker/                     # Dockerfiles and compose setups
└── .agents/                    # Agent rules, playbooks, and skills
```

---

## 3. Communication Patterns

### Synchronous (Interservice / Gateway):

- Fastify routes validate all incoming request bodies, params, and queries using `TypeBox` schemas defined in `@openbase/contracts`.
- Services communicate internally via typed HTTP clients or gRPC where performance mandates.

### Asynchronous (Workflows & Events):

- Webhooks from external platforms (e.g. Allegro notification, InPost tracking status update) hit the `integration-service`.
- The webhook receiver immediately responds with `200 OK` (to prevent external retry storms) after pushing an event or starting a workflow execution in Temporal.
- Workflows must use deterministic execution rules (no non-deterministic date calls or random number generation in workflow code; push side effects to Activities).

---

## 4. Single-Command Self-Hosting (Docker Compose)

Every service and worker MUST have a production-ready, multi-stage Dockerfile located in `apps/<service>/Dockerfile` or `docker/`.
The root `docker-compose.yml` provides:

1. `postgres`: PostgreSQL 17 database.
2. `temporal`: Temporal server container + UI (`localhost:8233`).
3. `minio`: S3-compatible storage for shipping waybills (PDF/ZPL) and invoices.
4. `api-gateway`: Port 4000.
5. `temporal-worker`: Background activity executor.
6. `web`: Port 3000 (Next.js operator console).
