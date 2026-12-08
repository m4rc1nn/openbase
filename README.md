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

## Architecture Diagrams

For deeper architectural views covering the multi-tenant database ER diagram, FEFO inventory & stock sync engine, auth/RBAC & OAuth2 token refresh, inbound order sync & webhooks, and deployment network isolation, see [docs/architecture.md](docs/architecture.md).

### 1. System & Runtime Architecture

```mermaid
flowchart TB
    Browser["Operator Browser (Next.js UI)"]
    Web["apps/web - Next.js 16 + BFF Proxy (/api/proxy, /api/auth)"]
    API["apps/api - Fastify REST API + RBAC + Webhook Ingestion"]
    PG[("PostgreSQL 17 (Domain Tables + outbox_events)")]
    Redis[("Redis 7 (Rate Limiting)")]
    MinIO[("MinIO S3 (100x150 mm Labels)")]
    Outbox["apps/outbox-dispatcher (FOR UPDATE SKIP LOCKED)"]
    Temporal["Temporal Server (Workflows + Schedules)"]
    Worker["apps/temporal-worker (Activities + Sync + Fulfillment)"]
    Core["@openbase/integrations-core (Registry, BaseHttpClient, RateLimiter)"]
    Ext["External APIs (Allegro, InPost, Future Marketplaces & Couriers)"]

    Browser -->|"HTTPS + HttpOnly Session Cookie"| Web
    Web -->|"x-openbase-session + CSRF Checked"| API
    API --> PG
    API --> Redis
    API -->|"Stream Labels"| MinIO
    PG -->|"Claim Pending / Expired Leases"| Outbox
    Outbox -->|"Start / Signal Workflows"| Temporal
    Temporal --> Worker
    Worker --> PG
    Worker -->|"Upload Labels"| MinIO
    Worker --> Core
    Core -->|"OAuth2 / REST / HMAC"| Ext
    Ext -->|"Inbound Webhooks"| API
```

### 2. Order Lifecycle & Inventory State Machine

```mermaid
stateDiagram-v2
    [*] --> NEW: Inbound Order Sync (Reserve Stock)
    NEW --> PAID: Payment Confirmed
    NEW --> CANCELLED: Cancelled (Release Reservations)
    PAID --> PACKED: Packing Station / Label Generated (Stays PACKED)
    PAID --> CANCELLED: Cancelled (Release Reservations)
    PACKED --> DISPATCHED: Carrier Handover (FEFO fulfillOrderInventoryInTx)
    PACKED --> CANCELLED: Cancelled (Release Reservations)
    DISPATCHED --> DELIVERED: All Shipments Delivered / Allegro PICKED_UP
    DISPATCHED --> RETURNED: Operator Return (Manual Inspection, No Auto-Restock)
    DELIVERED --> RETURNED: Operator Return (Manual Inspection, No Auto-Restock)
    CANCELLED --> [*]
    RETURNED --> [*]
```

### 3. Fulfillment, Transactional Outbox & Tracking Sync

```mermaid
sequenceDiagram
    actor Operator
    participant Web as "apps/web (BFF)"
    participant API as "apps/api"
    participant DB as "PostgreSQL"
    participant Outbox as "outbox-dispatcher"
    participant Worker as "temporal-worker"
    participant Carrier as "Marketplace / Courier"
    participant S3 as "MinIO S3"

    Operator->>Web: Dispatch Shipment (Packing Station)
    Web->>API: POST /v1/shipments (Idempotency-Key)
    API->>DB: Insert shipment + outbox_events (Single Tx)
    API-->>Operator: 202 Accepted (dispatchId)

    Outbox->>DB: Claim outbox_events (FOR UPDATE SKIP LOCKED)
    Outbox->>Worker: Start fulfillOrderWorkflow
    Worker->>Carrier: 3-Tier Label Creation (Existing -> WzA -> Direct)
    Worker->>S3: Upload 100x150 mm PDF Label
    Worker->>Carrier: Update Marketplace Fulfillment (READY_FOR_SHIPMENT)
    Note over Worker,Carrier: On failure, Saga cancels created shipment or records compensationFailure

    loop Every TRACKING_SYNC_INTERVAL_MINUTES (Default 10m)
        Worker->>Carrier: reconcileMarketplaceTrackingActivity (Events + Open Orders + Backfill)
        Worker->>Carrier: syncCarrierTrackingBatchActivity (Paginated Carrier Tracking)
        Worker->>DB: persistShipmentTrackingProgressInTx (FOR UPDATE + audit_logs)
    end
```

### 4. Monorepo Package & Connector Dependencies

```mermaid
flowchart LR
    subgraph Apps["Runtime Applications"]
        Web["apps/web"]
        API["apps/api"]
        Worker["apps/temporal-worker"]
        Dispatcher["apps/outbox-dispatcher"]
    end

    subgraph Shared["Provider-Agnostic Core Packages"]
        Contracts["@openbase/contracts"]
        Authz["@openbase/authorization"]
        Security["@openbase/security"]
        Storage["@openbase/storage"]
        Database["@openbase/database"]
        IntCore["@openbase/integrations-core"]
    end

    subgraph Connectors["Pluggable Connectors"]
        Allegro["@openbase/integration-allegro"]
        InPost["@openbase/integration-inpost"]
        Future["Future Marketplace / Courier / Invoice Adapters"]
    end

    Web --> Contracts
    Web --> Authz
    API --> Contracts
    API --> Authz
    API --> Security
    API --> Storage
    API --> Database
    API --> IntCore
    Dispatcher --> Contracts
    Dispatcher --> Database
    Worker --> Contracts
    Worker --> Security
    Worker --> Storage
    Worker --> Database
    Worker --> IntCore

    Allegro --> IntCore
    Allegro --> Contracts
    InPost --> IntCore
    InPost --> Contracts
    Future --> IntCore
    Future --> Contracts
```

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

### 1. Environment Configuration & Secret Generation

Generate local `.env` files across all workspace apps (`apps/api/.env`, `apps/temporal-worker/.env`, `apps/outbox-dispatcher/.env`, `apps/web/.env.local`, `packages/database/.env`, and root `.env`) with strong auto-generated `OPENBASE_SECRET_KEY`, PostgreSQL, Redis, and MinIO passwords:

```bash
pnpm run env:setup
```

### 2. Start Infrastructure & Apply Migrations

Start PostgreSQL, password-protected Redis, Temporal Server, and MinIO in the background (dev ports are bound strictly to `127.0.0.1`; `docker-compose.prod.yml` publishes only the web console and zero internal infrastructure ports):

```bash
docker compose up -d                                                                # Local dev infrastructure (127.0.0.1 only)
docker compose --profile full up -d --build                                         # Infrastructure + API, Web, outbox-dispatcher, temporal-worker
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile full up -d --build  # Hardened production stack
```

Apply pending PostgreSQL migrations:

```bash
pnpm run db:migrate
```

### 3. First-Installation Admin Setup & Recovery

On a fresh installation with zero users, OpenBase boots fail-closed: every console route redirects to `/setup`, where you create the initial administrator account with an email and password (minimum 12 characters). Once created, `/setup` closes permanently (`410 Gone`).

- **Headless / VPS pre-boot setup (optional):** Create the initial admin before exposing port `3000`:
  ```bash
  pnpm run admin:bootstrap
  ```
- **Forgot password (admin recovery without SMTP):** Reset any active user's password or mint a single-use 30-minute `/reset-password?token=...` link from the host:
  ```bash
  pnpm run admin:reset-password
  pnpm run admin:reset-password -- --email admin@company.com --link
  ```
- **Team onboarding:** Sign in as an administrator and open **Settings -> Users** (`/settings/users`) to create `manager`, `warehouse_picker`, or additional `admin` accounts using one-time 24-hour invite links or optional temporary passwords, and issue one-time password reset links for team members.

Local dev service endpoints (loopback `127.0.0.1` only):

- PostgreSQL: `127.0.0.1:5432`
- Redis: `127.0.0.1:6379` (password-authenticated via `REDIS_PASSWORD`)
- Temporal UI: `http://127.0.0.1:8233`
- MinIO S3 API: `http://127.0.0.1:9000`
- MinIO Web Console: `http://127.0.0.1:9001`

To stop infrastructure:

```bash
docker compose down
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
- `instance_setup` - Singleton first-installation completion lock preventing duplicate admin setup
- `users` - Operator accounts (`admin`, `manager`, `warehouse_picker`) with `scrypt` password hashes, active/disabled status, lockout tracking, and forced password change flag
- `user_sessions` - Revocable opaque user sessions storing SHA-256 token hashes with idle and absolute expiration timestamps
- `password_reset_tokens` - Single-use SHA-256 hashed tokens for team invites (`INVITE`) and password recovery (`RESET`)
- `api_keys` - SHA-256 hashed machine-to-machine API keys with prefix, role, scopes, expiration, and revocation
- `integrations` - Marketplace, courier, and invoice connections with AES-256-GCM encrypted credentials
- `orders` - Order records with external platform mapping and status indexes
- `order_items` - Order line items with currency, pricing, and VAT rates
- `webhook_events` - Inbound webhooks with unique compound deduplication indexes `(source, integration_id, external_event_id)`
- `outbox_events` - Transactional outbox events with lease locking (`locked_by`, `locked_until`), retry counters, and deduplication keys
- `order_status_history` - Audit trail of order status transitions with previous/new status, actor tracking, and correlation IDs
- `order_sync_runs` - Durable order synchronization run history (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`) with partial unique active-run protection, outbox/Temporal correlation, progress counters, and sanitized error diagnostics
- `audit_logs` - Immutable audit trail tracking actors, resources, and payload changes
- `shipments` - Courier and Allegro WzA shipment records (`shipment_id`, `tracking_number`, `label_storage_key`, `dispatch_confirmed_at`, `cancelled_at`)
- `products`, `product_variants` - Product catalog with partial unique SKU indexes and composite tenant foreign keys
- `variant_inventory_revisions`, `inventory_levels`, `inventory_lots`, `inventory_movements`, `inventory_reservations`, `marketplace_offers`, `product_listings` - Single-warehouse (`MAIN`) per-account inventory engine with versioned stock levels, FIFO/lot records, immutable movement ledger, order reservations, and marketplace offer/listing sync tracking (no multi-warehouse transfers or full WMS)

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
- `BaseHttpClient` - Provider-agnostic HTTP client with trailing-slash normalization, `AbortSignal.timeout`, `RateLimiter`, and HTTP 429 `Retry-After` handling
- `CredentialVault` - AES-256-GCM envelope encryption with unique 12-byte IVs and authentication tags
- `RateLimiter` - Token-bucket rate limiter for external platform quota compliance
- `InMemoryRefreshLock` - Concurrency lock preventing OAuth2 token refresh stampedes
- `verifyWebhookSignature` - Timing-safe HMAC-SHA256 signature verification for inbound webhooks
- `IntegrationRegistry` - Pluggable registry supporting dynamic connector registration and lookup
- `createSchemaValidator` - Compiled TypeBox runtime validator (`check`, `assert`, `parse`) raising typed `SchemaValidationError` for external boundaries
- `ClientPool` - Keyed client lifecycle manager preserving rate limiter state across calls

### `@openbase/integration-allegro`

Allegro marketplace connector with domain-driven modular architecture:

- Implements `MarketplaceAdapter` using `ClientPool` and modular domain clients (`orders`, `inventory`, `fulfillment`, `shipments`)
- 100% TypeBox schema validation for checkout forms, buyers, line items, offer modification commands, and WzA shipment commands
- Syncs orders via Allegro REST checkout forms API into standard OpenBase order DTOs
- Creates and fetches _Wysyłam z Allegro_ (WzA) shipments and downloads 100x150 mm (`pageSize: "A6"`) PDF labels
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

- Deterministic workflow execution sandbox (`syncOrdersWorkflow`, `fulfillOrderWorkflow`, `syncInventoryWorkflow`, `syncShipmentTrackingWorkflow`)
- Scheduled tracking reconciliation (`syncShipmentTrackingWorkflow`, `TRACKING_SYNC_INTERVAL_MINUTES` default `10`) splitting marketplace event/backfill reconciliation from paginated provider-agnostic carrier tracking, transitioning `DISPATCHED -> DELIVERED` atomically with `audit_logs`
- Zero credentials in workflow history: activity-level decryption via `CredentialVault`
- Saga pattern courier compensation pipeline with explicit compensation failure escalation
- Workflow-level page-by-page synchronization with single-activity idempotent order page processing (`syncOrdersPageActivity` with `FOR UPDATE` page-index guard and `continueAsNew`), keeping full order payloads and PII out of Temporal history
- Recurring marketplace syncs managed via Temporal Schedules API with `ScheduleOverlapPolicy.SKIP`, reconciled at worker startup and ensured explicitly on initial integration activation using a shared Temporal client closed on graceful shutdown
- Monotonic version guard and periodic activity heartbeats for inventory batch synchronization
- Multi-stage production container build with graceful shutdown on SIGTERM/SIGINT

### `@openbase/api`

Fastify backend REST API gateway microservice:

- 100% TypeBox schema validation with `@fastify/type-provider-typebox`
- Multi-mode authentication: opaque SHA-256 DB-backed user sessions (`x-openbase-session` / cookie), stateless external-IdP JWT verification (`RS256` / `EdDSA` via JWKS or public key), and SHA-256 hashed machine-to-machine API keys normalized into `request.auth`
- Redis-backed distributed rate limiting (`@fastify/rate-limit` + `ioredis`) with strict auth/setup limits and production startup fail-closed env validation
- First-install setup (`/api/v1/setup/*`), interactive auth & recovery (`/api/v1/auth/*`), and admin-only team user management (`/api/v1/users/*`) endpoints with immutable audit logging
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
- `hashPassword` / `verifyPassword` - Constant-time `node:crypto` `scrypt` password hashing with random salts and dummy verification against timing enumeration
- `generateOpaqueToken` / `hashOpaqueToken` / `verifyOpaqueTokenHash` - Cryptographically random 256-bit session and invite/reset tokens with SHA-256 hashing and timing-safe checks
- Cryptographically random API key generation (>= 256-bit entropy) with SHA-256 hashing and timing-safe verification
- Organizational roles (`admin`, `manager`, `warehouse_picker`), explicit `Permission` scopes (including admin-only `users:read` and `users:write`), runtime guards (`isRole`, `isPermission`, `parsePermissions`), and strictly typed `AuthContext`

### `apps/web` (Operator Console)

Next.js 16 App Router operator console and WMS interface:

- Server-side BFF proxy (`/api/proxy/[...path]`) and Auth BFF (`/api/auth/*`) forwarding strictly allowlisted API paths and HTTP methods to `OPENBASE_API_URL` (never `NEXT_PUBLIC_API_URL`), managing `HttpOnly; SameSite=Lax; Secure` session cookies, enforcing CSRF `Origin`/`Sec-Fetch-Site` validation, and streaming waybill downloads
- Fail-closed first-installation `/setup` gate (email + password only), `/login` with self-hosted recovery guidance, `/reset-password` for one-time invite/reset tokens, `/change-password` for temporary passwords, and admin-only **Users & Access** (`/settings/users`) workspace for onboarding managers and warehouse pickers
- Typed API client built on `@openbase/contracts` with structured RFC 9457 `ApiProblemError` normalization and centralized TanStack Query v5 key factory
- Design system built on Tailwind CSS v4, `shadcn/ui` primitives, `next-themes` color-scheme theming, and OpenBase-specific status/readiness components
- Persistent client UI preferences via Zustand (`openbase:ui:v1`) and responsive `AppShell` with live API, PostgreSQL, and Temporal readiness monitoring
- Standardized operational data tables (`components/data-table/` with TanStack Table v8, entity-ID selection across pages, sticky bulk action bars, inline primary/secondary row action buttons alongside right-edge Operations menus, URL-driven filters, and formula-safe CSV export) plus accessible Base UI `ToastProvider` notifications
- Orders Inbox & Detail Workspace (`/orders`, `/orders/[id]`) with URL-driven filters (including `createdFrom`/`createdTo` date range), `useInfiniteQuery` cursor pagination ("Load more"), compact 125%-scaling-friendly columns (Order, Product thumbnail/name/qty, Customer, Delivery, Payment & verified COD, Shipment & 100x150 mm PDF Label, Actions), cross-page row selection, atomic batch status transitions, batch merged 100x150 mm PDF label printing (`POST /api/proxy/v1/shipments/labels/batch`), single-row inline expansion (`OrderExpandedRow` with lazy-loaded `Items` | `Shipping & Customer` | `History` tabs), and dedicated `/orders/[id]` workspace with persistent Order Identity Header, URL-synced `Overview` | `Items` | `Shipping & Customer` | `History` tabs, reservation-backed product variant deep links, and manual return-inspection reminders (no automatic restock on `RETURNED`)
- Packing Station (`/packing`) with cursor-paginated packable order queue (`PAID` / `PACKED`) sorted by closest Allegro `dispatchDeadline` then FIFO, `?orderId=` deep-linking, manual UUID/external ID lookup, large line-item thumbnails and `> 1` quantity highlights, Web Audio acoustic feedback, Allegro WzA + direct courier fallback shipment dispatch, dispatch status polling, 100x150 mm inline print/download, and printable picking lists
- Integrations Management (`/integrations`, `/integrations/allegro/callback`) with connector status table, token health badges, one-click Allegro OAuth2 connect/reconnect (server-side `ALLEGRO_CLIENT_ID`/`ALLEGRO_CLIENT_SECRET` + DB row-locked automatic token refresh), guided InPost credential forms (including courier `config.senderAddress`), custom-provider JSON fallback, durable `order_sync_runs` tracking with outbox/Temporal reconciliation and live progress/error notices, explicit credential rotation preserving blanks, and graceful deactivation confirmation
- Self-service API Keys Management (`/api-keys` UI and `/v1/api-keys` CRUD endpoints) remains planned as a dedicated follow-up milestone (the underlying `api_keys` table and `apps/api` API key auth remain active for machine-to-machine integrations)
- Products Catalog (`/products`, `/products/[id]`, & `/products/bulk-edit`) with product thumbnails, aggregated `MAIN` stock columns, integration/stock-status filters, icon-only `Adjust stock` / `Edit` row actions, inline expandable row details (`ProductExpandedRow` with per-variant `MAIN` stock breakdown, movement history, and direct stock adjustment), dedicated `/products/[id]` full editor (stock counters, active order reservations, movement history, and stock adjustment), searchable unlinked Offer Picker, and safe `OPENING_BALANCE` stock initialization, duplication, bulk archive/restore, and spreadsheet-style bulk editor with optimistic concurrency conflict resolution
- Offers (`/marketplace-offers`) with offer thumbnails, durable sync-run progress polling with stale-run recovery and outbox failure propagation, inline expandable row details (`OfferExpandedRow`), scoped auto-pairing, manual pairing with optional `OPENING_BALANCE` stock initialization, icon-only `Link` / `Sync stock now` row actions, and bulk unpair

### Helper Scripts

- `pnpm run env:setup` (`scripts/setup-env.mjs`): Interactive environment configuration wizard that validates inputs, auto-generates strong random `OPENBASE_SECRET_KEY`, PostgreSQL, Redis, and MinIO passwords, writes `.env` files for root Docker Compose, `apps/api`, `apps/temporal-worker`, `apps/outbox-dispatcher`, `apps/web`, and `packages/database` with `0600` permissions, and optionally runs `db:migrate`. Supports `--yes` (non-interactive defaults) and `--dry-run`.
- `pnpm run db:migrate`: Applies pending Drizzle migrations in `packages/database`.
- `pnpm run admin:bootstrap` (`scripts/bootstrap-admin.mjs`): Optional headless CLI to create the initial administrator account before exposing the web console (permanently closing `/setup`).
- `pnpm run admin:reset-password` (`scripts/reset-password.mjs`): Host-level password recovery CLI to set a new password directly (hidden prompt or `--password-file`) or generate a single-use 30-minute `/reset-password?token=...` link (`--link`), revoking all active sessions.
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
