# OpenBase

OpenBase is a self-hosted, open-source multi-channel e-commerce integration platform and order management system (BaseLinker alternative).

It connects marketplaces (Allegro, Amazon, eBay, Shopify), couriers (InPost, DPD, DHL), and accounting services (Fakturownia) with an operator console and warehouse management workflow.

---

## Technical Architecture

- Monorepo: Turborepo + pnpm workspace
- Language: 100% TypeScript (strict ESM NodeNext module resolution)
- Database: PostgreSQL 17 + Drizzle ORM (UUIDv7 identifiers, relations, and migration tooling)
- Workflow Engine: Temporal (resilient retries, deterministic orchestration, saga rollbacks)
- Storage & Cache: MinIO (S3-compatible document storage) and Redis 7 (distributed locks and rate limiting)
- Frontend: Next.js 16 + React 19 + Tailwind CSS + TanStack Table v8 / Query v5
- Backend Services: Fastify microservices with TypeBox JSON schema validation

---

## Repository Structure

```
openbase/
├── apps/
│   ├── web/                     # Next.js 16 operator console and WMS interface
│   └── docs/                    # Technical and API documentation portal
├── packages/
│   ├── contracts/               # Shared TypeBox DTOs, request/response contracts, and formats
│   ├── database/                # Drizzle ORM schemas, relations, PostgreSQL client, and migrations
│   ├── integrations-core/       # Adapter interfaces, CredentialVault (AES-256-GCM), RateLimiter, Webhooks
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
docker compose up -d
```

Service endpoints:

- PostgreSQL: `localhost:5432` (db: `openbase`, user: `openbase`, password: `openbase_dev_password`)
- Redis: `localhost:6379`
- Temporal UI: `http://localhost:8233`
- MinIO S3 API: `http://localhost:9000`
- MinIO Web Console: `http://localhost:9001` (user: `minioadmin`, password: `minioadmin_dev_password`)

To stop infrastructure:

```bash
docker compose down
```

### 2. Environment Configuration

Copy the sample environment file:

```bash
cp .env.example .env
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
- `integrations` - Marketplace, courier, and invoice connections with AES-256-GCM encrypted credentials
- `orders` - Order records with external platform mapping and status indexes
- `order_items` - Order line items with currency, pricing, and VAT rates
- `webhook_events` - Inbound webhooks with unique compound deduplication indexes `(source, external_event_id)`
- `audit_logs` - Immutable audit trail tracking actors, resources, and payload changes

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
