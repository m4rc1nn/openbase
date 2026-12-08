# OpenBase Architecture Deep-Dive

This document complements the high-level diagrams in [README.md](../README.md) with detailed views of the multi-tenant database schema, FEFO inventory engine, security & OAuth2 lifecycle, inbound sync & webhook ingestion, and deployment isolation.

---

## 1. Multi-Tenant Database Schema

All tenant data is partitioned by `account_id` with RFC 9562 UUIDv7 primary keys.

```mermaid
erDiagram
    ACCOUNTS ||--o{ USERS : "has"
    ACCOUNTS ||--o{ API_KEYS : "owns"
    ACCOUNTS ||--o{ INTEGRATIONS : "connects"
    ACCOUNTS ||--o{ ORDERS : "owns"
    ACCOUNTS ||--o{ PRODUCTS : "owns"
    ACCOUNTS ||--o{ OUTBOX_EVENTS : "emits"
    ACCOUNTS ||--o{ AUDIT_LOGS : "records"

    USERS ||--o{ USER_SESSIONS : "holds"

    INTEGRATIONS ||--o{ ORDERS : "syncs"
    INTEGRATIONS ||--o{ SHIPMENTS : "dispatches"
    INTEGRATIONS ||--o{ MARKETPLACE_OFFERS : "mirrors"
    INTEGRATIONS ||--o{ PRODUCT_LISTINGS : "publishes"
    INTEGRATIONS ||--o{ ORDER_SYNC_RUNS : "tracks"
    INTEGRATIONS ||--o{ WEBHOOK_EVENTS : "receives"

    ORDERS ||--o{ ORDER_ITEMS : "contains"
    ORDERS ||--o{ ORDER_STATUS_HISTORY : "audits"
    ORDERS ||--o{ SHIPMENTS : "ships_via"
    ORDERS ||--o{ SHIPMENT_COMMANDS : "idempotent_wza"
    ORDERS ||--o{ INVENTORY_RESERVATIONS : "reserves"

    PRODUCTS ||--o{ PRODUCT_VARIANTS : "has"
    PRODUCT_VARIANTS ||--|| INVENTORY_LEVELS : "tracks"
    PRODUCT_VARIANTS ||--o{ INVENTORY_LOTS : "fefo_batches"
    PRODUCT_VARIANTS ||--o{ INVENTORY_MOVEMENTS : "ledger"
    PRODUCT_VARIANTS ||--o{ INVENTORY_RESERVATIONS : "allocated_to"
    PRODUCT_VARIANTS ||--o{ PRODUCT_LISTINGS : "linked_to"
    MARKETPLACE_OFFERS ||--o| PRODUCT_LISTINGS : "paired_via"
```

---

## 2. Inventory, FEFO Lots & Marketplace Stock Sync

`inventory_levels` is the authoritative source of truth for stock (`sellable = max(0, onHand - reserved - safetyStock)`), backed by an immutable `inventory_movements` ledger, deterministic FEFO lot deductions, and monotonic `variant_inventory_revisions` for marketplace push.

```mermaid
flowchart TB
    subgraph StockCore["PostgreSQL Single-Warehouse Inventory Engine"]
        Levels["inventory_levels (onHand, reserved, safetyStock)"]
        Lots["inventory_lots (FEFO: expires_at ASC NULLS LAST, received_at ASC)"]
        Movements["inventory_movements (Immutable Ledger + Idempotency Key)"]
        Reservations["inventory_reservations (ACTIVE / RELEASED / FULFILLED)"]
        Revisions["variant_inventory_revisions (Monotonic Revision Counter)"]
    end

    subgraph Triggers["Transactional Mutations (SELECT ... FOR UPDATE)"]
        Manual["Manual Adjustment / Opening Balance / Import"]
        OrderNew["Order NEW or PAID (reserveOrderInventoryInTx)"]
        OrderCancel["Order CANCELLED (releaseOrderInventoryInTx)"]
        OrderDispatch["Order DISPATCHED / DELIVERED (fulfillOrderInventoryInTx)"]
    end

    subgraph Sync["Marketplace Offer & Stock Sync"]
        Offers["marketplace_offers (syncMarketplaceOffersWorkflow)"]
        Listings["product_listings (requestedVersion, lastSyncedVersion)"]
        Outbox["outbox_events (INVENTORY_SYNC)"]
        SyncWf["syncInventoryWorkflow -> pushInventoryStock"]
    end

    Manual -->|"DELTA / SET"| Levels
    Manual -->|"Positive creates lot; Negative clears expired first"| Lots
    Manual --> Movements
    Manual --> Revisions

    OrderNew -->|"Lock reservations -> revisions -> levels"| Reservations
    OrderNew --> Levels
    OrderCancel -->|"Release ACTIVE reservation"| Reservations
    OrderCancel --> Levels
    OrderDispatch -->|"Deduct non-expired lots only (expires_at >= CURRENT_DATE)"| Lots
    OrderDispatch --> Levels
    OrderDispatch --> Movements
    OrderDispatch --> Revisions

    Offers -->|"Pair / Auto-Pair"| Listings
    Revisions --> Outbox
    Outbox --> SyncWf
    SyncWf -->|"Push sellable when requestedVersion > lastSyncedVersion"| Listings
```

---

## 3. Auth, RBAC, BFF Security & OAuth2 Token Refresh

Browser traffic never accesses Fastify directly. The Next.js BFF enforces CSRF, path allowlisting, and body size caps while Fastify enforces RBAC scopes and row-locked OAuth2 token rotation.

```mermaid
sequenceDiagram
    actor Operator
    participant BFF as "apps/web (BFF Proxy & Auth)"
    participant API as "apps/api (Fastify)"
    participant DB as "PostgreSQL"
    participant Vault as "CredentialVault (AES-256-GCM)"
    participant Worker as "apps/temporal-worker"
    participant OAuth as "External OAuth2 Provider"

    Note over Operator,DB: First-install /setup gate closes permanently (410 Gone) after admin creation
    Operator->>BFF: POST /api/auth/login (email + password)
    BFF->>API: POST /api/v1/auth/login (Bounded 64 KB body)
    API->>DB: Verify scrypt hash + atomic failed_login_attempts
    API-->>BFF: Session token + User scopes
    BFF-->>Operator: Set HttpOnly SameSite=Lax Cookie (Token stripped from JSON)

    Operator->>BFF: Mutating request to /api/proxy/v1/...
    BFF->>BFF: Validate CSRF (Origin / Sec-Fetch-Site) + Route Allowlist + 2 MB Cap
    BFF->>API: Forward with x-openbase-session (or JWT / API Key)
    API->>API: AuthPlugin -> AuthContext + fastify.requireScopes(...)

    Note over Worker,OAuth: Concurrent activity token refresh with PostgreSQL row lock
    Worker->>DB: SELECT ... FROM integrations FOR UPDATE
    Worker->>Vault: Decrypt credentials (Strict 12B IV + 16B GCM authTagLength)
    alt Token expiring soon or HTTP 401 retry
        Worker->>OAuth: POST /auth/oauth/token (Form-encoded body + 15s timeout)
        OAuth-->>Worker: New accessToken + rotated refreshToken
        Worker->>Vault: Re-encrypt rotated credentials
        Worker->>DB: Persist encryptedCredentials + updated tokenExpiresAt
    end
```

---

## 4. Inbound Order Sync & Webhook Ingestion

High-volume order synchronization runs page-by-page without storing order payloads or customer PII in Temporal workflow history, while inbound webhooks are HMAC-verified and deduplicated at ingestion.

```mermaid
sequenceDiagram
    participant Schedule as "Temporal Schedule (ORDER_SYNC_INTERVAL_MINUTES)"
    participant SyncWf as "syncOrdersWorkflow"
    participant PageAct as "syncOrdersPageActivity"
    participant Ext as "Marketplace REST API"
    participant DB as "PostgreSQL"

    Schedule->>SyncWf: Trigger scheduled sync (Skipped if manual run active)
    loop Page-by-page (MAX_PAGES_PER_EXECUTION = 10 -> ContinueAsNew)
        SyncWf->>PageAct: { integrationId, syncRunId, cursor, pageIndex }
        PageAct->>Ext: Fetch checkout forms page (BaseHttpClient + RateLimiter)
        PageAct->>DB: persistOrdersInTx (OMS ownership + marketplaceConflict guard)
        PageAct->>DB: reserveOrderInventoryInTx + update order_sync_runs (FOR UPDATE)
        PageAct-->>SyncWf: { nextCursor, hasMore, metrics } (Zero PII in history)
    end
    SyncWf->>DB: markIntegrationSyncedActivity + completeOrderSyncRunActivity

    Note over Ext,DB: Parallel real-time inbound webhook pipeline
    Ext->>DB: POST /v1/webhooks/:provider/:integrationId -> Verify HMAC-SHA256
    DB->>DB: Insert webhook_events (Unique source + integration_id + external_event_id) + outbox_events
    DB-->>SyncWf: outbox-dispatcher starts processWebhookWorkflow
```

---

## 5. Deployment & Network Isolation Topology

Local development binds infrastructure ports strictly to `127.0.0.1`, while hardened production (`docker-compose.prod.yml`) exposes only `apps/web` behind a TLS reverse proxy on a private Docker bridge network.

```mermaid
flowchart TB
    subgraph Internet["Public Network (Production Only)"]
        User["Operators & Admins (HTTPS)"]
        Webhooks["External Webhooks (HTTPS)"]
    end

    subgraph Edge["Reverse Proxy / TLS Termination"]
        Proxy["Caddy / Nginx (HTTPS -> HTTP)"]
    end

    subgraph PrivateNet["Private Docker Bridge Network (No Public DB/Queue Ports)"]
        Web["apps/web (:3000) - Next.js BFF"]
        API["apps/api (:4000) - Fastify API"]
        Worker["apps/temporal-worker"]
        Dispatcher["apps/outbox-dispatcher"]
        PG[("PostgreSQL 17 (:5432)")]
        Redis[("Redis 7 (:6379)")]
        Temporal["Temporal Server (:7233)"]
        MinIO[("MinIO S3 (:9000)")]
    end

    User -->|"443 TLS"| Proxy
    Webhooks -->|"443 TLS (/api/v1/webhooks/*)"| Proxy
    Proxy --> Web
    Proxy -->|"Webhook routes only"| API
    Web --> API
    API --> PG
    API --> Redis
    API --> MinIO
    Dispatcher --> PG
    Dispatcher --> Temporal
    Worker --> Temporal
    Worker --> PG
    Worker --> MinIO
```
