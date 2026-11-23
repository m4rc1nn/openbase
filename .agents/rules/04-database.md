# 04 - Database & Drizzle ORM Standards

## 1. Database Philosophy

PostgreSQL is the single source of truth for OpenBase.
All tables, relations, indexes, and custom types are declared using **Drizzle ORM** in `@openbase/database` (`packages/database`).

### Core Rules:

1. **Schema as Code:** No manual SQL alterations in production or staging. All changes must be codified in Drizzle schema files and tracked via Drizzle migrations.
2. **UUIDv7 / Sequential IDs:** Primary keys for e-commerce entities (orders, order items, packages, logs) should use timestamp-sortable identifiers (UUIDv7 or `cuid2`) to prevent B-tree fragmentation and preserve insertion order.
3. **Explicit Timestamps:** Every table must have `created_at` (timestamptz default now) and `updated_at` (timestamptz default now with auto-update trigger or ORM hook).
4. **Soft Deletes Where Appropriate:** High-value commercial records (orders, invoices, customer addresses) must NEVER be hard-deleted. Use `deleted_at: timestamp` nullable fields.

---

## 2. High-Performance Indexing Strategy

In an e-commerce platform processing millions of sync events, unindexed foreign keys or query filters will collapse the database.

### Mandatory Indexes:

- **Tenant / Organization ID:** Every multi-account table must index `organization_id` / `account_id`.
- **External Order Identifiers:** Fast lookups by marketplace reference:
  - `UNIQUE INDEX ON orders (integration_id, external_order_id)`
- **Order Status & Workflow State:**
  - `INDEX ON orders (status, created_at DESC)`
- **Inventory Barcode & SKU:**
  - `UNIQUE INDEX ON product_variants (sku)`
  - `INDEX ON product_variants (ean)`
- **Webhook Deduplication:**
  - `UNIQUE INDEX ON webhook_events (source, external_event_id)`

---

## 3. Migration Safety & Zero-Downtime

1. **Non-blocking Operations:**
   - Do NOT run `ALTER TABLE ADD COLUMN` with a heavy non-null default without validating PostgreSQL execution characteristics.
   - Adding indexes on large tables must use `CONCURRENTLY` in production scripts.
2. **Breaking Changes Pattern (Expand/Contract):**
   - If renaming a column: Step 1: Add new column. Step 2: Write to both. Step 3: Backfill. Step 4: Read from new. Step 5: Remove old column in a subsequent release.
3. **Review Migration SQL:** Before applying any migration, agents must inspect the generated `.sql` file in `packages/database/drizzle/` to confirm safety.
