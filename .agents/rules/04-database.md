# 04 - Database & Drizzle ORM Standards

## 1. Database Philosophy

PostgreSQL is the single source of truth for OpenBase.
All tables, relations, indexes, and custom types are declared using **Drizzle ORM** in `@openbase/database` (`packages/database`).

### Core Rules:

1. **Schema as Code:** No manual SQL alterations in production or staging. All changes must be codified in Drizzle schema files and tracked via Drizzle migrations.
2. **UUIDv7 / Sequential IDs:** Primary keys for all entities MUST use RFC 9562 monotonic UUIDv7 via `uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey()` (implemented in `packages/database/src/uuid.ts`) to prevent B-tree fragmentation and preserve chronological insertion order.
3. **Typed JSONB Columns:** Every `jsonb` column must declare explicit TypeScript types via `.$type<...>()` so consumers never rely on `as` type assertions.
4. **Explicit Timestamps & Pool Shutdown:** Every table must have `created_at` (timestamptz default now) and `updated_at` (timestamptz default now) where mutable. Services creating a `DbClient` via `createDb()` MUST call `await db.close()` on graceful shutdown.
5. **Soft Deletes Where Appropriate:** High-value commercial records (orders, invoices, customer addresses) must NEVER be hard-deleted. Use `deleted_at: timestamp` nullable fields.

---

## 2. High-Performance Indexing Strategy

In an e-commerce platform processing millions of sync events, unindexed foreign keys or query filters will collapse the database.

### Mandatory Indexes:

- **Tenant / Organization ID:** Every multi-account table must index `organization_id` / `account_id`.
- **External Order Identifiers:** Fast lookups by marketplace reference:
  - `UNIQUE INDEX ON orders (integration_id, external_order_id)`
- **Order Status & Workflow State:**
  - `INDEX ON orders (account_id, (COALESCE(external_created_at, created_at)) DESC, id DESC)` (`orders_account_effective_created_id_idx`, added via zero-downtime migration `0015_steep_nicolaos.sql` for newest-first order listing, keyset cursor pagination, and `createdFrom`/`createdTo` date filtering)
  - `INDEX ON orders (account_id, created_at DESC, id DESC)` (legacy insert-time keyset index retained for zero-downtime compatibility)
  - `INDEX ON orders (status, created_at DESC)`
- **Inventory Barcode & SKU:**
  - `UNIQUE INDEX ON product_variants (sku)`
  - `INDEX ON product_variants (ean)`
- **Webhook Deduplication:**
  - `UNIQUE INDEX ON webhook_events (source, integration_id, external_event_id)`
- **Product & Offer Media (`image_url`):**
  - `products`, `product_variants`, `marketplace_offers`, and `order_items` include nullable `image_url: text` columns (added via zero-downtime migration `0011_last_runaways.sql`); `order_items.image_url` stores an order-time snapshot so historical orders retain their item thumbnail even if catalog media later changes.
- **Virtual FEFO Inventory Lots & Expiry Dates (`inventory_lots` & `inventory_movements.expires_at`):**
  - Added via migration `0013_purple_omega_flight.sql` (`expires_at: date` nullable on `inventory_movements` and `inventory_lots` table with `source_movement_id`, `received_at`, `expires_at`, `initial_quantity`, `remaining_quantity`).
  - Partial indexes: `inventory_lots_fifo_active_idx (account_id, variant_id, received_at ASC, id ASC) WHERE remaining_quantity > 0` and `inventory_lots_expiry_active_idx (account_id, variant_id, expires_at ASC) WHERE remaining_quantity > 0 AND expires_at IS NOT NULL`.
  - **Deployment order & backfill:** Complete migration `0013_purple_omega_flight.sql` (including its idempotent, tenant-isolated remainder backfill) before starting lot-aware application instances.
  - **FEFO & reconciliation invariant:** `inventory_levels` remains the authoritative source of truth for stock, reservations, and marketplace sync. New positive `onHand` mutations (`DELTA > 0`, `SET` increase, `OPENING_BALANCE`, explicit offer stock initialization) create lots, while negative `onHand` mutations deduct active lots in deterministic FEFO order (`expires_at ASC NULLS LAST, received_at ASC, id ASC` with `FOR UPDATE`) in the same transaction:
    - **Order `DISPATCHED` / `DELIVERED`** excludes already-expired lots (`expires_at < CURRENT_DATE` UTC) completely so customer sales only consume non-expired stock (soonest-expiring valid dated lots first, then undated lots oldest-received first). Every path transitioning an order into `DISPATCHED` or `DELIVERED` from a non-fulfilled status (REST single/batch status updates, Temporal handover confirmation `confirmOrderDispatched`, and inbound marketplace sync) MUST execute `fulfillOrderInventoryInTx` atomically inside the same PostgreSQL transaction (`SELECT ... FOR UPDATE` on `orders` and `inventory_reservations`) for strictly `exactly-once` fulfillment safe against retries. `OrderStatus.DELIVERED` is reached automatically when all active (non-cancelled) shipments on a `DISPATCHED` order report `DELIVERED` via carrier tracking, when Allegro `fulfillment.status` is `PICKED_UP`, or via manual operator transition.
    - **Order `RETURNED`** does NOT automatically restore stock or mutate `inventory_levels`; physical returns require a separate manual inspection and stock receipt/adjustment workflow.
    - **Manual stock reductions** (`DELTA < 0`, `SET` decrease) include already-expired lots so operators clear expired stock first (earliest expiry first, then undated lots oldest-received first).
    - Reservations and releases never mutate lots. Historical shortfall or expired-only remaining lots on `DISPATCH` never block stock operations and never invent synthetic lots, while database write errors always roll back the entire transaction.
- **Durable Order Sync Tracking (`order_sync_runs`):**
  - Added via zero-downtime migration `0014_purple_sebastian_shaw.sql` (`id` UUIDv7, `account_id`, `integration_id` composite FK, nullable `outbox_event_id` FK with `ON DELETE SET NULL`, `workflow_id`, `trigger_source` `MANUAL | INITIAL | SCHEDULED`, `status` `PENDING | RUNNING | COMPLETED | FAILED`, `fetched_count`, `persisted_count`, `pages_processed`, `last_processed_cursor`, `started_at`, `completed_at`, `error_code`, `error_message`).
  - Partial unique index `order_sync_runs_active_integration_uidx (account_id, integration_id) WHERE status IN ('PENDING', 'RUNNING')` prevents overlapping active runs per integration, alongside history index `order_sync_runs_account_integration_created_idx (account_id, integration_id, created_at DESC)` and `order_sync_runs_outbox_event_idx (outbox_event_id)`.
- **First-Install State, Users, Sessions & Password Reset Tokens (`instance_setup`, `users`, `user_sessions`, `password_reset_tokens`):**
  - Added via zero-downtime migration `0016_light_nehzno.sql` with UUIDv7 primary keys:
    - `instance_setup`: Singleton row (`UNIQUE INDEX instance_setup_singleton_key_uidx (singleton_key)`) recording `completed_at` and `completed_by_user_id`.
    - `users`: Tenant-scoped operator accounts (`account_id`, normalized lowercase `email`, nullable `name`, nullable `scrypt` `password_hash` while invite is pending, `role`, `status` `ACTIVE | DISABLED`, `must_change_password`, `failed_login_attempts`, `locked_until`, `last_login_at`, `deleted_at`) with `INDEX users_account_idx (account_id)` and partial `UNIQUE INDEX users_email_active_uidx (email) WHERE deleted_at IS NULL`.
    - `user_sessions`: Opaque revocable sessions storing only SHA-256 `token_hash` (`UNIQUE INDEX user_sessions_token_hash_uidx`), sliding `expires_at`, hard `absolute_expires_at`, `revoked_at`, `last_seen_at`, and indexes on `user_id`, `account_id`, and `expires_at`.
    - `password_reset_tokens`: Single-use SHA-256 hashed tokens (`UNIQUE INDEX password_reset_tokens_token_hash_uidx`) supporting `purpose` `INVITE | RESET`, `expires_at`, `used_at`, and indexes on `(user_id, used_at)` and `(expires_at)`.
- **Offer Stock Cap & Purchase Cost Snapshots (`0018_productive_dexter_bennett.sql`):**
  - `product_listings.max_published_stock`: nullable `integer` (`>= 1` enforced at contract/API layer; `null` = no cap).
  - `product_variants.purchase_price_gross`: nullable `numeric(12, 2)` stored strictly on `product_variants` (never on parent `products`).
  - `order_items.unit_purchase_price_gross` (`numeric(12, 2)`) and `order_items.unit_purchase_price_currency` (`text`): nullable order-time snapshot columns preserving historical unit cost and currency.
- **Integration Parent Binding & Single-Active Bound Courier (`0019_integration_parent_binding.sql`):**
  - `integrations.parent_integration_id`: nullable `uuid` column serving as the single source of truth linking a `MARKETPLACE_BOUND` courier integration (e.g. `ALLEGRO_WZA`) to its parent `MARKETPLACE` integration.
  - Tenant-safe composite self-referencing FK `integrations_account_parent_fk` (`(account_id, parent_integration_id) -> integrations (account_id, id) ON DELETE RESTRICT`) and self-link check `integrations_no_self_parent_chk`.
  - Partial lookup index `integrations_account_parent_idx (account_id, parent_integration_id) WHERE parent_integration_id IS NOT NULL` and partial unique index `integrations_active_parent_courier_uidx (account_id, parent_integration_id) WHERE parent_integration_id IS NOT NULL AND type = 'COURIER' AND status = 'ACTIVE'` enforcing at most one active bound courier per parent marketplace while preserving inactive historical rows.
- **Stateless Shipment Labels (`0020_drop_shipment_label_storage.sql`):**
  - Dropped legacy `label_object_key` and `label_size_bytes` columns from `shipments`; PDF labels are streamed live from courier/WzA APIs without object storage persistence.
- **Shared DB-Locked OAuth Refresh & Domain Placement:**
  - `refreshOAuthCredentialsLocked` (`packages/database/src/integrations/oauth-refresh.ts`) serializes OAuth2 token refresh per integration via `SELECT ... FOR UPDATE` and is shared by both `apps/api` and `apps/temporal-worker`.
  - Application-specific domain orchestration stays in the owning app rather than `@openbase/database`: `pairing-domain.ts` lives in `apps/api/src/services/marketplace-offers/`, and `import-domain.ts` lives in `apps/temporal-worker/src/activities/offers/`.
- **Product Sets / Bundles (`0021_product_bundles.sql`):**
  - `product_variants.kind` (`'STANDARD' | 'BUNDLE'`, default `'STANDARD'`) distinguishes physical items from flat 1-level virtual sets and single-product multipacks.
  - `product_bundle_components` stores `(account_id, bundle_variant_id, component_variant_id, quantity, sort_order)` with composite tenant FKs, `quantity > 0` and no-self-reference checks, unique `(account_id, bundle_variant_id, component_variant_id)`, and reverse lookup index `(account_id, component_variant_id)`.
  - `inventory_reservations_active_item_uidx` is unique on `(account_id, order_item_id, variant_id) WHERE status = 'ACTIVE'` so a single ordered set line reserves each physical component variant atomically.
  - `packages/database/src/inventory/bundles.ts` computes bottleneck stock (`min(floor(sellable / quantity))`), propagates component stock revisions to parent sets, rejects manual stock adjustments on `BUNDLE` variants (`BUNDLE_STOCK_IS_COMPUTED`), and freezes `order_items.metadata.bundleSnapshot` on order reservation so later set edits never alter open/historical orders.
- **Deliveries / Goods Receipts (`0022_deliveries.sql`):**
  - `deliveries` stores goods receipt headers (`id` UUIDv7, `account_id`, sequential `number` `PZ/YYYY/NNNN` per account via advisory transaction lock, nullable `supplier_name`, `external_document_number`, `received_at`, `notes`, `created_by_user_id`, `idempotency_key`, `request_hash`, `deleted_at`) with partial unique indexes on `(account_id, number) WHERE deleted_at IS NULL` and `(account_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.
  - `delivery_items` stores 1-to-1 links to virtual FEFO `inventory_lots` (`lot_id` with unique partial index `(account_id, lot_id) WHERE lot_id IS NOT NULL`), allowing multiple lines for the same variant with different expiry dates, plus `quantity > 0`, `expires_at`, `unit_purchase_price_gross`, `currency`, and `sort_order`.
  - `INVENTORY_REFERENCE_TYPES` includes `'DELIVERY'` so every receipt/edit/reversal movement links to `deliveries.id`.
  - Creating, editing, and soft-deleting deliveries run atomically inside PostgreSQL transactions locking `deliveries`, sorted `product_variants`, sorted `inventory_levels`, and sorted `inventory_lots` `FOR UPDATE`, preventing reductions below consumed lot quantity (`initial_quantity - remaining_quantity`), supporting optimistic locking via `expectedUpdatedAt`, and propagating stock revisions to marketplace offers and parent sets. Pre-feature manual `RECEIPT` lots are not backfilled.
- **Short-Lived Bulk-Edit Selection Sessions (`0023_gorgeous_union_jack.sql`):**
  - `bulk_edit_selections` stores `(id, account_id, created_by_user_id, entity_type, entity_ids, expires_at, created_at)` indexed by `(account_id, expires_at)` so selecting more than 50 rows (`50 < N <= 2500`) across `/products`, `/sets`, or `/marketplace-offers` passes a compact `?selectionId=<uuid>` to bulk-edit workspaces without overflowing browser/proxy URL length limits.
  - `product_bulk_edits.response_payload` stores idempotent bulk-edit responses across products, sets (`sets:` key prefix), and marketplace offers (`offers:` key prefix).
- **Planned Delivery Orders & Minimum Stock Alerts (`0024_planned_deliveries.sql`):**
  - `deliveries.status` (`'DRAFT' | 'RECEIVED'`, default `'RECEIVED'` with `CHECK` constraint `deliveries_status_chk`) lets operators prepare planned deliveries (`planned_number` `ZD/YYYY/NNNN`, `planned_at` nullable timestamptz) without mutating `inventory_levels`, `inventory_lots`, or marketplace stock sync.
  - `deliveries.received_at` and `delivery_items.lot_id` are nullable for `DRAFT` rows; confirming receipt (`POST /api/v1/deliveries/:id/receive`, permitted for `deliveries:receive` including `warehouse_picker` and `inventory:write`) atomically assigns `PZ/YYYY/NNNN`, creates `inventory_lots`, updates `inventory_levels`, and optionally splits unreceived remainders to a new `ZD` draft (`splitRemainingToDraft`).
  - Partial index `deliveries_account_status_effective_idx (account_id, status, (COALESCE(received_at, planned_at, created_at)) DESC, id DESC) WHERE deleted_at IS NULL`.
  - `inventory_levels.min_stock_alert`: nullable integer (`>= 0`, CHECK constraint `inventory_levels_min_stock_alert_non_negative_chk`), triggering operator restock alerts (`isBelowMinStock`, `BELOW_MIN_ALERT`, `/` Overview, `/analytics`) without holding stock back from marketplace sales. (`safety_stock` was removed in migration `0029_drop_safety_stock.sql`.)
- **Delivery Receipt Idempotency (`0025_delivery_receive_idempotency.sql`):**
  - `deliveries.receive_idempotency_key` and `deliveries.receive_request_hash`: nullable text columns with partial unique index `deliveries_account_receive_idempotency_uidx (account_id, receive_idempotency_key) WHERE receive_idempotency_key IS NOT NULL`, persisted atomically on `DRAFT -> RECEIVED` promotion so retrying `POST /api/v1/deliveries/:id/receive` with the same key and payload returns the recorded receipt while mismatched payloads return `409 Conflict`.
- **Canonical Enums & Typed JSONB (`0026_salty_wallflower.sql`):**
  - Replaced loose string/record JSONB columns and enums with canonical TypeBox-aligned Drizzle union types across orders, integrations, shipments, outbox events, products, and inventory.
- **OAuth2 Nonce Replay Protection (`0027_brainy_roland_deschain.sql`):**
  - `oauth_nonces` stores single-use consumed OAuth state nonces (`nonce` primary key, `expires_at` indexed via `oauth_nonces_expires_at_idx`) for atomic database-backed CSRF replay prevention across API replicas.
- **Uppercase Audit Actor Type Normalization (`0030_normalize_audit_actor_types.sql`):**
  - Normalized legacy lowercase `actor_type` values (`user`, `api_key`, `system`, `workflow`, `webhook`) to uppercase across `inventory_movements`, `order_status_history`, and `audit_logs`, and added matching `CHECK` constraints (`inventory_movements_actor_type_chk`, `order_status_history_actor_type_chk`, `audit_logs_actor_type_chk`) enforcing `IN ('USER', 'API_KEY', 'SYSTEM', 'WORKFLOW', 'WEBHOOK')`.
- **Modular Inventory Domain Layout (`packages/database/src/inventory/`):**
  - Split into `types.ts`, `revisions.ts`, `mappers-and-lots.ts`, `adjustments.ts`, `reservations.ts`, `bundles.ts`, and a thin re-export barrel `domain.ts`.

---

## 3. Migration Safety & Zero-Downtime

1. **Non-blocking Operations:**
   - Do NOT run `ALTER TABLE ADD COLUMN` with a heavy non-null default without validating PostgreSQL execution characteristics.
   - Adding indexes on large tables must use `CONCURRENTLY` in production scripts.
2. **Breaking Changes Pattern (Expand/Contract):**
   - If renaming a column: Step 1: Add new column. Step 2: Write to both. Step 3: Backfill. Step 4: Read from new. Step 5: Remove old column in a subsequent release.
3. **Review Migration SQL:** Before applying any migration, agents must inspect the generated `.sql` file in `packages/database/drizzle/` to confirm safety.
