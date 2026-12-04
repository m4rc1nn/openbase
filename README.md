# OpenBase

OpenBase is a self-hosted, open-source multi-channel e-commerce integration platform and order management system (BaseLinker alternative).

It connects marketplaces (Allegro, Amazon, eBay, Shopify), couriers (InPost, DPD, DHL), and accounting services (Fakturownia) with an operator console and warehouse management workflow.

---

## Technical Architecture

- Monorepo: Turborepo + pnpm workspace
- Language: 100% strict TypeScript (ESNext + bundler resolution with tsup, enforced by `typescript-eslint`)
- Database: PostgreSQL 17 + Drizzle ORM (monotonic RFC 9562 UUIDv7 primary keys, typed JSONB, relations, and migration tooling)
- Workflow Engine: Temporal (resilient retries, deterministic orchestration, saga rollbacks)
- Storage & Cache: MinIO (S3-compatible document storage) and Redis 7 (distributed locks and rate limiting)
- Frontend: Next.js 16 (App Router) + React 19 + Tailwind CSS v4 + shadcn/ui + TanStack Table v8 / Query v5 + Zustand + `next-themes` + `next-intl` (EN/PL)
- Backend Services: Fastify microservices with TypeBox JSON schema validation

---

## Repository Structure

```
openbase/
├── apps/
│   ├── api/                     # Fastify REST API gateway, auth, and webhook ingestion
│   ├── outbox-dispatcher/       # Standalone PostgreSQL transactional outbox -> Temporal dispatcher
│   ├── temporal-worker/         # Temporal worker executing deterministic workflows & activities
│   ├── web/                     # Next.js 16 operator console and WMS interface
│   └── docs/                    # Technical and API documentation portal
├── packages/
│   ├── authorization/           # Roles, permission scopes, and normalized AuthContext helpers
│   ├── contracts/               # Shared TypeBox DTOs, request/response contracts, and formats
│   ├── database/                # Drizzle ORM schemas, relations, PostgreSQL client, and migrations
│   ├── security/                # CredentialVault (AES-256-GCM), API key hashing, and HMAC webhook verification
│   ├── integrations-core/       # Adapter interfaces, LRU ClientPool, RateLimiter, RefreshLock, Registry
│   ├── integration-allegro/     # Allegro marketplace connector (orders, inventory, fulfillment)
│   ├── integration-inpost/      # InPost courier connector (ShipX, Paczkomaty APM, tracking, waybills)
│   ├── storage/                 # S3/MinIO object storage client, streaming downloads, and in-memory test fake
│   ├── ui/                      # Shared design system components
│   ├── eslint-config/           # Shared ESLint configuration
│   └── typescript-config/       # Base TypeScript compiler configurations
├── docker-compose.yml           # Local multi-service infrastructure (PostgreSQL, Redis, Temporal, MinIO)
├── .agents/                     # Machine-readable architecture rules and ecosystem skills
└── AGENTS.md                    # Core operating instructions and verification rules
```

---

## Local Infrastructure Setup

### Prerequisites

- Node.js >= 22 (Engine target >= 24)
- pnpm >= 11
- Docker and Docker Compose

### 1. Start Local Infrastructure

Start PostgreSQL, Redis, Temporal Server, and MinIO in the background:

```bash
docker compose up -d                      # Infrastructure only (PostgreSQL, Redis, Temporal, MinIO)
docker compose --profile full up -d --build  # Infrastructure + API, outbox-dispatcher, temporal-worker
```

Service endpoints:

- PostgreSQL: `localhost:5432` (db: `openbase`, user: `openbase`, password: `openbase_dev_password`)
- Redis: `localhost:6379`
- Temporal UI: `http://localhost:8233`
- MinIO S3 API: `http://localhost:9000`
- MinIO Web Console: `http://localhost:9001` (user: `openbase_minio`, password: `openbase_minio_password`)

To stop infrastructure:

```bash
docker compose down
```

### 2. Environment Configuration & Database Bootstrap

Run the interactive environment setup script to generate `.env` files across all workspace apps (`apps/api/.env`, `apps/temporal-worker/.env`, `apps/outbox-dispatcher/.env`, `apps/web/.env.local`, `packages/database/.env`, and root `.env`), and optionally apply migrations and seed the local dev API key when PostgreSQL is running:

```bash
pnpm run env:setup
```

Or run migrations and dev API key seeding separately:

```bash
pnpm run db:migrate
pnpm run db:seed:dev
```

---

## Core Packages

### `@openbase/contracts`

TypeBox schema declarations for runtime validation and static TypeScript types:

- `AddressSchema` - Validated postal, building, and street address structures
- `OrderSchema`, `CreateOrderRequestSchema`, `BatchUpdateOrderStatusSchema` - Order entity contracts
- `CreateShipmentPayloadSchema`, `ShipmentResultSchema`, `TrackingStatusSchema` - Courier adapter contracts
- `InboundWebhookEventSchema` - Idempotent webhook delivery payload contract
- `ProblemDetailsSchema` - RFC 7807 structured HTTP error contract
- `PaginationQuerySchema` - Standard pagination and sorting query parameters

### `@openbase/database`

PostgreSQL schemas and relational client built on Drizzle ORM:

- `accounts` - Tenant organizations and account boundaries
- `api_keys` - SHA-256 hashed machine-to-machine API keys with prefix, role, scopes, expiration, and revocation
- `integrations` - Marketplace, courier, and invoice connections with AES-256-GCM encrypted credentials
- `orders` - Order records with external platform mapping and status indexes
- `order_items` - Order line items with currency, pricing, and VAT rates
- `webhook_events` - Inbound webhooks with unique compound deduplication indexes `(source, integration_id, external_event_id)`
- `outbox_events` - Transactional outbox events with lease locking (`locked_by`, `locked_until`), retry counters, and deduplication keys
- `order_status_history` - Audit trail of order status transitions with previous/new status, actor tracking, and correlation IDs
- `order_sync_runs` - Durable order synchronization run history (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`) with partial unique active-run protection, outbox/Temporal correlation, progress counters, and sanitized error diagnostics
- `audit_logs` - Immutable audit trail tracking actors, resources, and payload changes
- `products`, `product_variants` - Product catalog with partial unique SKU indexes and composite tenant foreign keys
- `variant_inventory_revisions`, `inventory_levels`, `inventory_movements`, `inventory_reservations`, `product_listings` - Two-tier versioned single-stock (`MAIN`) engine per tenant, immutable movement ledger, order reservations, and marketplace listing sync tracking

Database CLI commands:

```bash
pnpm --filter @openbase/database db:generate   # Generate SQL migrations from schema
pnpm --filter @openbase/database db:migrate    # Apply migrations to database
pnpm --filter @openbase/database db:push       # Push schema changes directly (dev mode)
pnpm --filter @openbase/database db:studio     # Launch Drizzle Studio web GUI
```

### `@openbase/integrations-core`

Unified connector SDK and security foundation:

- `MarketplaceAdapter`, `CourierAdapter`, `InvoiceAdapter` - Standardized connector interface contracts
- `CredentialVault` - AES-256-GCM envelope encryption with unique 12-byte IVs and authentication tags
- `RateLimiter` - Token-bucket rate limiter for external platform quota compliance
- `InMemoryRefreshLock` - Concurrency lock preventing OAuth2 token refresh stampedes
- `verifyWebhookSignature` - Timing-safe HMAC-SHA256 signature verification for inbound webhooks
- `IntegrationRegistry` - Pluggable registry supporting dynamic connector registration and lookup
- `createSchemaValidator` - Compiled TypeBox runtime validator (`check`, `assert`, `parse`) raising typed `SchemaValidationError` for external boundaries
- `ClientPool` - Keyed client lifecycle manager preserving rate limiter state across calls

### `@openbase/integration-allegro`

Allegro marketplace connector with domain-driven modular architecture:

- Implements `MarketplaceAdapter` using `ClientPool` and modular domain clients (`orders`, `inventory`, `fulfillment`)
- 100% TypeBox schema validation for checkout forms, buyers, line items, and offer modification commands
- Syncs orders via Allegro REST checkout forms API into standard OpenBase order DTOs
- Updates order fulfillment states (`READY_FOR_SHIPMENT`, `SENT`, `CANCELLED`)
- Propagates stock inventory quantity adjustments via offer change commands

### `@openbase/integration-inpost`

InPost ShipX courier connector with domain-driven modular architecture:

- Implements `CourierAdapter` using `ClientPool` and modular domain clients (`points`, `shipments`, `tracking`)
- 100% TypeBox schema validation for APM points, ShipX shipment requests/responses, and tracking events
- Discovers Paczkomaty APM automated parcel lockers with coordinates and addresses
- Issues standard and locker shipments with automatic package dimension binning (A/B/C)
- Downloads PDF/ZPL shipping waybills and tracks delivery status milestones

### `@openbase/temporal-worker`

Temporal background orchestration engine and activity worker:

- Deterministic workflow execution sandbox (`syncOrdersWorkflow`, `fulfillOrderWorkflow`, `syncInventoryWorkflow`)
- Zero credentials in workflow history: activity-level decryption via `CredentialVault`
- Saga pattern courier compensation pipeline with explicit compensation failure escalation
- Workflow-level page-by-page synchronization with single-activity idempotent order page processing (`syncOrdersPageActivity` with `FOR UPDATE` page-index guard and `continueAsNew`), keeping full order payloads and PII out of Temporal history
- Recurring marketplace syncs managed via Temporal Schedules API with `ScheduleOverlapPolicy.SKIP`, reconciled at worker startup and ensured explicitly on initial integration activation using a shared Temporal client closed on graceful shutdown
- Monotonic version guard and periodic activity heartbeats for inventory batch synchronization
- Multi-stage production container build with graceful shutdown on SIGTERM/SIGINT

### `@openbase/api`

Fastify backend REST API gateway microservice:

- 100% TypeBox schema validation with `@fastify/type-provider-typebox`
- Dual authentication: stateless asymmetric JWT verification (`RS256` / `EdDSA` via JWKS or public key) and SHA-256 hashed API keys normalized into `request.auth`
- Explicit scope-based RBAC authorization (`fastify.requireScopes`)
- Raw request body preservation (`fastify-raw-body`) for webhook HMAC verification
- RFC 9457 Problem Details error handler with structured parameter validation and correlation IDs
- Autonomous `/health/live` probe decoupled from external dependencies to prevent cascade restart storms
- Multi-dependency `/health/ready` probe with independent database and Temporal cluster reporting
- Graceful shutdown lifecycle management via `close-with-grace`
- Multi-stage production container build with non-root security context

### `@openbase/outbox-dispatcher`

Standalone transactional outbox dispatcher process:

- Claims pending and expired-lease events from `outbox_events` using PostgreSQL `FOR UPDATE SKIP LOCKED`
- Commits DB claims immediately before dispatching to Temporal (never holds DB transactions open across RPCs)
- Bounded concurrency, dispatch timeouts, lease recovery, and jittered exponential backoff retries
- Idempotent Temporal workflow dispatching with deterministic workflow IDs and already-started reconciliation

### `@openbase/security` & `@openbase/authorization`

Shared security and authorization primitives:

- `CredentialVault` - AES-256-GCM envelope encryption with unique 12-byte IVs and authentication tags
- `verifyWebhookSignature` - Timing-safe HMAC-SHA256 signature verification for inbound webhooks
- Cryptographically random API key generation (>= 256-bit entropy) with SHA-256 hashing and timing-safe verification
- Organizational roles (`admin`, `manager`, `warehouse_picker`), explicit `Permission` scopes, runtime guards (`isRole`, `isPermission`, `parsePermissions`), and strictly typed `AuthContext`

### `apps/web` (Operator Console)

Next.js 16 App Router operator console and WMS interface:

- Server-side BFF proxy (`/api/proxy/[...path]`) forwarding strictly allowlisted API paths and HTTP methods to `OPENBASE_API_URL` (never `NEXT_PUBLIC_API_URL`), with streaming support for waybill downloads and development-only `OPENBASE_DEV_API_KEY` injection
- Typed API client built on `@openbase/contracts` with structured RFC 9457 `ApiProblemError` normalization and centralized TanStack Query v5 key factory
- Design system built on Tailwind CSS v4, `shadcn/ui` primitives, `next-themes` color-scheme theming, and OpenBase-specific status/readiness components
- Persistent client UI preferences via Zustand (`openbase:ui:v1`) and responsive `AppShell` with live API, PostgreSQL, and Temporal readiness monitoring
- Standardized operational data tables (`components/data-table/` with TanStack Table v8, entity-ID selection across pages, sticky bulk action bars, inline primary/secondary row action buttons alongside right-edge Operations menus, URL-driven filters, and formula-safe CSV export) plus accessible Base UI `ToastProvider` notifications
- Orders Inbox & Detail Workspace (`/orders`, `/orders/[id]`) with URL-driven filters (including `createdFrom`/`createdTo` date range), `useInfiniteQuery` cursor pagination ("Load more"), batch-aggregated item/unit counts, cross-page row selection, atomic batch status transitions, shipment summary column, visible `Pack` / forward-status / `Label` / `Details` row actions, single-row inline expansion (`OrderExpandedRow` with lazy-loaded `Items` | `Shipping & Customer` | `History` tabs), and dedicated `/orders/[id]` workspace with persistent Order Identity Header, URL-synced `Overview` | `Items` | `Shipping & Customer` | `History` tabs, reservation-backed product variant deep links, and BFF label downloads
- Packing Station (`/packing`) with cursor-paginated packable order queue (`PAID` / `PACKED`), `?orderId=` deep-linking, manual UUID/external ID lookup, line-item thumbnails and quantity verification, Web Audio acoustic feedback, idempotent courier shipment dispatch, dispatch status polling, and BFF label download
- Integrations Management (`/integrations`, `/integrations/allegro/callback`) with connector status table, token health badges, one-click Allegro OAuth2 connect/reconnect (server-side `ALLEGRO_CLIENT_ID`/`ALLEGRO_CLIENT_SECRET` + DB row-locked automatic token refresh), guided InPost credential forms (including courier `config.senderAddress`), custom-provider JSON fallback, durable `order_sync_runs` tracking with outbox/Temporal reconciliation and live progress/error notices, explicit credential rotation preserving blanks, and graceful deactivation confirmation
- Self-service API Keys Management (UI, BFF proxy rules, `/v1/api-keys` CRUD endpoints/service, contracts, and `api_keys:*` scopes) is deferred for the PoC until interactive user JWT sessions are implemented (the underlying `api_keys` table and `apps/api` dual JWT/API-key auth plugin remain active for BFF `OPENBASE_DEV_API_KEY` authentication)
- Products Catalog (`/products`, `/products/[id]`, & `/products/bulk-edit`) with product thumbnails, aggregated `MAIN` stock columns, integration/stock-status filters, icon-only `Adjust stock` / `Edit` row actions, inline expandable row details (`ProductExpandedRow` with per-variant `MAIN` stock breakdown, movement history, and direct stock adjustment), dedicated `/products/[id]` full editor with `ProductStockCard` (stock counters, active order reservations, movement history, and stock adjustment), searchable unlinked Offer Picker, and safe `OPENING_BALANCE` stock initialization, duplication, bulk archive/restore, and spreadsheet-style bulk editor with optimistic concurrency conflict resolution
- Offers (`/marketplace-offers`) with offer thumbnails, durable sync-run progress polling with stale-run recovery and outbox failure propagation, inline expandable row details (`OfferExpandedRow`), scoped auto-pairing, manual pairing with optional `OPENING_BALANCE` stock initialization, icon-only `Link` / `Sync stock now` row actions, and bulk unpair

### Helper Scripts

- `pnpm run env:setup` (`scripts/setup-env.mjs`): Interactive environment configuration wizard that validates inputs, generates `OPENBASE_SECRET_KEY` and `OPENBASE_DEV_API_KEY`, writes `.env` files for root Docker Compose, `apps/api`, `apps/temporal-worker`, `apps/outbox-dispatcher`, `apps/web`, and `packages/database` with `0600` permissions, and optionally runs `db:migrate` + `db:seed:dev`. Supports `--yes` (non-interactive defaults) and `--dry-run`.
- `pnpm run db:migrate`: Applies pending Drizzle migrations in `packages/database`.
- `pnpm run db:seed:dev` (`scripts/seed-dev.mjs`): Idempotently seeds the `local-dev` account and an `admin` API key matching `OPENBASE_DEV_API_KEY` (generating one in `apps/web/.env.local` if missing).
- `pnpm run allegro:token` (`scripts/allegro-token.mjs`): Interactive local OAuth2 authorization code flow helper for obtaining Allegro production or sandbox `access_token` and `refresh_token` credentials.

---

## Development and Verification Gates

All code in this repository must pass all four quality gates:

```bash
pnpm run check-types   # TypeScript compilation check across all packages
pnpm run build         # Monorepo build via Turborepo
pnpm run test          # Vitest unit and integration test suites
pnpm run lint          # ESLint validation with zero warnings
pnpm run format        # Prettier formatting check
```

---

## License

AGPL-3.0 - Open Source Multi-Channel E-Commerce Integration Platform.
