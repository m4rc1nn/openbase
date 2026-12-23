# OpenBase

OpenBase is a self-hosted, open-source multi-channel e-commerce integration platform and order management system (BaseLinker alternative).

It connects marketplaces (Allegro, Amazon, eBay, Shopify), couriers (InPost, DPD, DHL), and accounting services (Fakturownia) with an operator console and warehouse management workflow.

## Sales dashboard

The overview opens on today’s marketplace sales for users with `orders:read`. It compares yesterday, seven days ago and one month ago up to the same Warsaw time, plus month-to-date against the prior month. Switch the cumulative chart between order value and count, filter by account or channel, and review bestsellers and unit growth. Other ranges (up to 366 days) compare with the preceding equal number of days. Gross includes delivery and unpaid orders, excludes cancellations and is before refunds. Currencies stay separate. The dashboard refreshes every minute via `GET /api/v1/orders/dashboard`. Operational alerts cover the full tenant queue independently of sales filters.

---

## Inventory

Search stock, lots and movement history by name, SKU or EAN. Sort stock by any displayed column and filter by physical quantity or expiry. The 30-day count opens the variant’s remaining lots due today through day 30 inclusive. Lot cards show cumulative unit counts for 7, 14 and 30 days, with expired and undated stock separate. Movement history supports date and type filters.

In Inventory → Lots and expiry, select up to 100 lots to assign a shared date, or open one product to review its lots. Editors can clear dates, split remaining units without moving stock, and confirm disposal of an expired lot. Linked receipt lines follow date changes and splits.

## Technical Architecture

- Monorepo: Turborepo + pnpm workspace
- Language: 100% strict TypeScript (ESNext + bundler resolution with tsup, enforced by `typescript-eslint`)
- Database: PostgreSQL 17 + Drizzle ORM (monotonic RFC 9562 UUIDv7 primary keys, typed JSONB, relations, and migration tooling)
- Workflow Engine: Temporal (resilient retries, deterministic orchestration, saga rollbacks, embedded outbox dispatcher)
- Frontend: Next.js 16 (App Router) + React 19 + Tailwind CSS v4 + shadcn/ui + TanStack Table v8 / Query v5 + `next-themes` + `next-intl` (EN/PL)
- Backend Services: Fastify microservices with TypeBox JSON schema validation

---

## Architecture Diagrams

Mermaid architecture diagrams (system and runtime topology, order lifecycle, fulfillment and tracking sync, package dependencies, database schema, inventory engine, auth and OAuth2 flow, order sync and webhooks, deployment isolation) live in [docs/architecture.md](docs/architecture.md).

---

## Repository Structure

```
openbase/
├── apps/
│   ├── api/                     # Fastify REST API gateway, auth, and webhook ingestion
│   ├── temporal-worker/         # Temporal worker + embedded transactional outbox dispatcher
│   └── web/                     # Next.js 16 operator console and WMS interface
├── packages/
│   ├── authorization/           # Roles, permission scopes, and normalized AuthContext helpers
│   ├── contracts/               # Shared TypeBox DTOs, provider contracts, request/response schemas
│   ├── database/                # Drizzle ORM schemas, relations, PostgreSQL client, OAuth refresh lock, migrations
│   ├── security/                # CredentialVault (AES-256-GCM), SHA-256 hashing, HMAC webhooks, error sanitization
│   ├── integrations-core/       # Adapter interfaces, courier capabilities, LRU ClientPool, RateLimiter, Registry
│   ├── integration-allegro/     # Allegro marketplace & WzA courier connector (orders, inventory, fulfillment)
│   ├── integration-inpost/      # InPost courier connector (ShipX, Paczkomaty APM, tracking, waybills)
│   ├── eslint-config/           # Shared ESLint configuration
│   └── typescript-config/       # Base TypeScript compiler configurations
├── docker-compose.yml           # Local multi-service infrastructure (PostgreSQL, Temporal)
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

Generate local `.env` files across all workspace apps (`apps/api/.env`, `apps/temporal-worker/.env`, `apps/web/.env.local`, `packages/database/.env`, and root `.env`) with strong auto-generated `OPENBASE_SECRET_KEY` and PostgreSQL passwords:

```bash
pnpm run env:setup
```

### 2. Start Infrastructure & Apply Migrations

Start PostgreSQL and Temporal Server in the background (dev ports are bound strictly to `127.0.0.1`; `docker-compose.prod.yml` publishes only the web console and zero internal infrastructure ports):

```bash
docker compose up -d                                                                # Local dev infrastructure (127.0.0.1 only)
docker compose --profile full up -d --build                                         # Infrastructure + API, Web, temporal-worker (5 services)
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile full up -d --build  # Hardened production stack
```

For low-RAM VPS hosts (2 GB - 4 GB), layer `deploy/vps/docker-compose.low-ram.yml` on top of `docker-compose.prod.yml` and optionally build locally and stream images over SSH with `deploy/vps/deploy-ssh.sh`:

```bash
DEPLOY_HOST=user@your-vps.example.com ./deploy/vps/deploy-ssh.sh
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
- Temporal UI: `http://127.0.0.1:8233`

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
- `orders` - Order records with external platform mapping and a unique instance-wide order number. Use `pnpm run db:migrate` for migration 0026, including a resumable backfill and concurrent index build after the migration transaction. Order list cursors retain PostgreSQL microseconds and use the order ID to break ties.
- `order_items` - Order line items with currency, pricing, and VAT rates
- `webhook_events` - Inbound webhooks with unique compound deduplication indexes `(source, integration_id, external_event_id)`
- `outbox_events` - Transactional outbox events with lease locking (`locked_by`, `locked_until`), retry counters, and deduplication keys
- `order_status_history` - Audit trail of order status transitions with previous/new status, actor tracking, and correlation IDs
- `order_sync_runs` - Durable order synchronization run history (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`) with partial unique active-run protection, outbox/Temporal correlation, progress counters, and sanitized error diagnostics
- `audit_logs` - Immutable audit trail tracking actors, resources, and payload changes
- `shipments` - Courier and Allegro WzA shipment records (`external_shipment_id`, `tracking_number`, `label_format`, `dispatch_confirmed_at`, `cancelled_at`; labels streamed live without object storage)
- `products`, `product_variants`, `product_bundle_components` - Product catalog with partial unique SKU indexes, composite tenant foreign keys, and flat 1-level sets/multipacks (`kind = 'BUNDLE'`) whose stock is computed from limiting physical components and snapshotted onto orders at reservation time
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
- In-process rate limiting (`@fastify/rate-limit`) with strict auth/setup limits and production startup fail-closed env validation
- First-install setup (`/api/v1/setup/*`), interactive auth & recovery (`/api/v1/auth/*`), and admin-only team user management (`/api/v1/users/*`) endpoints with immutable audit logging
- Explicit scope-based RBAC authorization (`fastify.requireScopes`)
- Raw request body preservation (`fastify-raw-body`) for webhook HMAC verification
- RFC 9457 Problem Details error handler with structured parameter validation and correlation IDs
- Autonomous `/health/live` probe decoupled from external dependencies to prevent cascade restart storms
- Multi-dependency `/health/ready` probe with independent database and Temporal cluster reporting
- Graceful shutdown lifecycle management via `close-with-grace`
- Multi-stage production container build with non-root security context

### Embedded Outbox Dispatcher (`apps/temporal-worker/src/outbox/dispatcher.ts`)

Runs inside `@openbase/temporal-worker`:

- Claims pending and expired-lease events from `outbox_events` using PostgreSQL `FOR UPDATE SKIP LOCKED`
- Commits DB claims immediately before dispatching to Temporal (never holds DB transactions open across RPCs)
- Bounded concurrency, dispatch timeouts, lease recovery, jittered exponential backoff retries, and `DEAD_LETTER` cascade to `order_sync_runs` / `marketplace_offer_sync_runs`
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
- Persistent client UI preferences via zero-dependency `useSyncExternalStore` (`openbase:ui:v1`) and responsive `AppShell` with live API, PostgreSQL, and Temporal readiness monitoring
- Standardized operational data tables (`components/data-table/` with TanStack Table v8, entity-ID selection across pages, sticky bulk action bars, inline primary/secondary row action buttons alongside right-edge Operations menus, URL-driven filters, and formula-safe CSV export) plus accessible Base UI `ToastProvider` notifications
- Orders Inbox & Detail Workspace (`/orders`, `/orders/[id]`) with searchable #numbers, Allegro Sales Center links filtered by external order ID, URL-driven filters (including `createdFrom`/`createdTo` date range), `useInfiniteQuery` cursor pagination ("Load more"), compact 125%-scaling-friendly columns (Order, Product thumbnail/name/qty, Customer, Delivery, Payment & verified COD, Shipment & 100x150 mm PDF Label, Actions), cross-page row selection, atomic batch status transitions, batch merged 100x150 mm PDF label printing (`POST /api/proxy/v1/shipments/labels/batch`), single-row inline expansion (`OrderExpandedRow` with lazy-loaded `Items` | `Shipping & Customer` | `History` tabs), and dedicated `/orders/[id]` workspace with persistent Order Identity Header, URL-synced `Overview` | `Items` | `Shipping & Customer` | `History` tabs, reservation-backed product variant deep links, and manual return-inspection reminders (no automatic restock on `RETURNED`)
- Picking and packing (`/packing`) with cursor-paginated packable order queue (`PAID` / `PACKED`) sorted by closest Allegro `dispatchDeadline` then FIFO, `?orderId=` deep-linking, lookup by OpenBase number, UUID, marketplace ID or tracking number, source channel and sales account labels with account and stage filters, loaded queue counts, COD/conflict attention indicators, per-unit EAN/SKU scans and row confirmation for products and set components, a recipient and destination check, collapsed prices, a combined pack and prepare label action that waits for the packing confirmation, large line-item thumbnails and `> 1` quantity highlights, Web Audio acoustic feedback, order-scoped courier eligibility (preventing cross-account Allegro WzA selection while allowing independent direct courier fallback), dispatch status polling, automatic loading of an available PDF for the selected order, 100x150 mm inline print/download, and printable picking lists. New shipments use the #number as the InPost reference or default Wysyłam z Allegro label text. Per-package text takes precedence over templates. Use `{{orderNumber}}` for the OpenBase number or `{{externalOrderId}}` for the marketplace reference. Carrier layout determines what appears on paper.
- Integrations Management (`/integrations`, `/integrations/allegro/callback`) with connector status table, parent marketplace linkage badges, token health badges, one-click Allegro OAuth2 connect/reconnect (server-side `ALLEGRO_CLIENT_ID`/`ALLEGRO_CLIENT_SECRET` + DB row-locked automatic token refresh), guided `ALLEGRO_WZA` (single active bound courier per Allegro account) and InPost credential forms (including courier `config.senderAddress`), custom-provider JSON fallback, durable `order_sync_runs` tracking with outbox/Temporal reconciliation and live progress/error notices, explicit credential rotation preserving blanks, and cascade-deactivation warnings
- Self-service API Keys Management (`/api-keys` UI and `/v1/api-keys` CRUD endpoints) remains planned as a dedicated follow-up milestone (the underlying `api_keys` table and `apps/api` API key auth remain active for machine-to-machine integrations)
- Products (`/products`, `/products/[id]`, `/products/bulk-edit`, `/sets`, `/sets/[id]`, `/sets/bulk-edit`) with product thumbnails, SKU or variant count, per-currency gross catalog prices or ranges, available quantities, integration/stock-status filters, bulk editing, and sets presented as a subsection of the Products workspace. Sets support flat 1-level product sets and multipacks with inline component pills, low-stock highlights, computed availability and limiting-component hints, status/channel filters, bulk archive/restore/edit, and a single-screen editor combining set contents, details, unified save, live stock summary, and linked marketplace offers
- Navigation groups daily work into Fulfillment, Catalog and Warehouse. The Settings menu above the account holds permitted Integrations and Users links.
- Inventory (`/inventory`, `/deliveries`) as a separate operator workspace from Products, with physical and reserved stock, dispatched units over the last 30 days, inline editable minimum stock (`safetyStock`), immutable movement history, expiry lots, and links to goods receipts. Operators with `inventory:write` have separate **Add to stock** and **Remove from stock** actions. Each opens a row based form for up to 100 products; receipts suggest an existing lot expiry and removals default to FEFO while allowing a specific lot to be selected. Bulk adjustment results retain failed rows for correction while successful movements are recorded. Deliveries record and edit received quantities, lot expiry dates, purchase prices, and stock updates. Product variant detail continues to expose relevant stock, reservation, lot, and movement context.
- Delivery orders (`/delivery-orders`) are saved purchase order documents under **Warehouse**. Each row expands for line progress and prints a standalone A4 order. Operators select catalog variants and ordered quantities, may create a basic product for later catalog completion, and record supplier and expected delivery details. The row action **Receive** records full or partial quantities and expiry dates, creates a linked goods receipt, and updates stock atomically. Remaining quantities stay available for later receipts.
- Offers (`/marketplace-offers`, `/marketplace-offers/bulk-edit`) with offer thumbnails, durable sync-run progress polling with stale-run recovery and outbox failure propagation, inline expandable row details (`OfferExpandedRow`), scoped auto-pairing, manual pairing with `All`/`Products`/`Sets` filters and optional `OPENING_BALANCE` stock initialization, `Create set from this offer`, icon-only `Link` / `Sync stock now` row actions, bulk sync/stock-cap editing, and bulk unpair

### Helper Scripts

- `pnpm run env:setup` (`scripts/setup-env.mjs`): Interactive environment configuration wizard that validates inputs, auto-generates strong random `OPENBASE_SECRET_KEY` and PostgreSQL passwords, writes `.env` files for root Docker Compose, `apps/api`, `apps/temporal-worker`, `apps/web`, and `packages/database` with `0600` permissions, and optionally runs `db:migrate`. Supports `--yes` (non-interactive defaults) and `--dry-run`.
- `pnpm run db:migrate`: Applies pending Drizzle migrations in `packages/database`.
- `pnpm run admin:bootstrap` (`scripts/bootstrap-admin.mjs`): Optional headless CLI to create the initial administrator account before exposing the web console (permanently closing `/setup`).
- `pnpm run admin:reset-password` (`scripts/reset-password.mjs`): Host-level password recovery CLI to set a new password directly (hidden prompt or `--password-file`) or generate a single-use 30-minute `/reset-password?token=...` link (`--link`), revoking all active sessions.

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

To check the database workflows, point `DATABASE_URL` at a disposable PostgreSQL database and run the following commands.

```bash
pnpm run db:migrate
pnpm run test:integration
RUN_PG_INTEGRATION=true pnpm --filter @openbase/api run test tests/services/delivery-orders.integration.test.ts
```

## License

AGPL-3.0 - Open Source Multi-Channel E-Commerce Integration Platform.

## Stocktakes and manual orders

Run `pnpm run db:migrate` before using the stocktake module. Under Inventory, open Stocktake to count all standard variants or selected items. Scan an EAN and press Enter to add one unit. Enter zero explicitly for missing stock. Save a draft to resume later. Posting applies physical differences in one transaction. If stock changed, refresh the sheet and recount affected items. Bundles derive availability from their components.

Under Orders, choose Add order. Select standard PLN products, customer and delivery details and payment terms. Submission reserves sellable inventory immediately. Paid and cash-on-delivery orders enter packing. Dispatch consumes the reservation and cancellation before dispatch releases it.
