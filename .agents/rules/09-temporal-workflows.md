# 09 - Temporal Workflows and Resilient Orchestration

## 1. Architectural Philosophy

Temporal is the single source of truth for asynchronous process execution, distributed transactions, and long-running state machines in OpenBase.

All long-running, scheduled, or retryable business operations (order synchronization, package shipping, stock level push, invoice generation) MUST be executed through Temporal workflows and activities.

---

## 2. Determinism and Workflow Sandbox Standards

Temporal workflows run inside a deterministic execution sandbox. A workflow function must yield identical sequences of commands whenever replayed against its historical event log.

### Absolute Rules for Workflow Code (`src/workflows/`):

1. **No Direct External I/O:**
   - Workflows must NEVER access the filesystem (`fs`), network (`fetch`, `http`), database, or environment variables (`process.env`).
   - Workflows must NEVER directly instantiate or invoke integration adapters (`AllegroMarketplaceAdapter`, `InPostCourierAdapter`).
   - All side effects and external communications MUST be delegated to Activities.

2. **No Non-Deterministic Operations Outside Temporal APIs:**
   - Use Temporal's `workflow.sleep()` instead of `setTimeout()` or `setInterval()`.
   - Use Temporal's deterministic time (`workflow.now()`) or pass timestamps from Activities.
   - Do not invoke `crypto.randomUUID()` or `Math.random()` inside workflows to generate external identifiers. Generate IDs in Activities or derive stable deterministic IDs from workflow arguments.

3. **Strict Type-Only Activity Imports:**
   - Workflow files must import Activity definitions strictly using `import type`:
     ```typescript
     import type * as activities from "../activities/index.js";
     ```
   - Workflow proxies are created using `workflow.proxyActivities<typeof activities>(options)`.

---

## 3. Credential Protection (Zero Secrets in Workflow History)

Temporal persists all Workflow inputs, outputs, signals, and event histories in its database and displays them in the Temporal Web UI.

1. **Never Pass Decrypted Credentials or Binaries to Workflows:**
   - Workflow inputs and results must ONLY carry entity identifiers and sanitized metadata (`{ integrationId }`, `{ webhookEventId }`, `{ shipmentId, trackingNumber }`).
   - Workflows and activities must never pass raw PDF/ZPL binaries or raw webhook payloads through Temporal history.
2. **Activity-Level Decryption:**
   - The Activity is responsible for reading encrypted credentials from PostgreSQL, decrypting them in-memory via `CredentialVault`, calling external APIs, and returning sanitized metadata. Shipping labels are fetched on demand directly from the Allegro WzA or courier API by `apps/api` when downloaded.

---

## 4. Saga Pattern & Courier Compensation Pipeline

Fulfillment requires coordinating external couriers and marketplaces while strictly separating **label creation** from **carrier handover (`DISPATCHED`)**. When downstream operations fail, compensating actions must restore consistency:

```
try:
    shipment = createCourierShipmentActivity(...)      // verifies COD via resolveCodAmountDue, rejects marketplaceConflict & duplicate active shipments
    persistShipmentDetailsActivity(...)                // ensures order is PACKED (never DISPATCHED) and logs SHIPMENT_CREATED
    updateMarketplaceFulfillmentActivity(...)          // attaches tracking number and pushes PACKED (READY_FOR_SHIPMENT), keeping order PACKED
catch error:
    if shipment was created:
        try:
            cancelCourierShipmentActivity(shipment)
        catch compensationError:
            recordCompensationFailureActivity(...)     // records metadata.compensationFailure for operator review
    throw error
```

### Core Rules for Compensation & Lifecycle Safety:

1. **Label Creation vs. Handover (`DISPATCHED`) & Label Hierarchy:**
   - `createCourierShipmentActivity` follows a strict 3-tier label resolution hierarchy: (1) reuse existing Allegro checkout-form shipments (`GET /order/checkout-forms/{id}/shipments`, downloading WzA A6 PDF if UUID) without creating duplicates, yielding to Priority 2 when `shipment_commands` already has a `SUCCESS` WzA UUID for the order so retries after transient storage/network errors still download the PDF label; (2) create via Allegro Shipment Management API (_Wysyłam z Allegro_) when `allegroDeliveryMethodId` matches a configured delivery service (enforcing `insurance.amount >= cashOnDelivery.amount`); (3) fall back to direct `CourierAdapter` (e.g. InPost ShipX) for non-Allegro orders, unsupported WzA methods, or HTTP 403 missing `allegro:api:shipments:*` scopes when a fallback `courierIntegrationId` is provided (`AllegroShipmentScopeError`, `UnsupportedDeliveryMethodError` are non-retryable when no fallback exists).
   - `fulfillOrderWorkflow` creates the shipment (`shipments.status = CREATED`), uploads the waybill, attaches tracking to the marketplace (`READY_FOR_SHIPMENT`), and leaves the order in `PACKED`.
   - Transitioning to `DISPATCHED` and executing `fulfillOrderInventoryInTx` occur atomically and idempotently (`SELECT ... FOR UPDATE` on `orders` and `inventory_reservations`) strictly upon actual carrier handover (via `PATCH /v1/orders/:id/status`, `POST /v1/orders/batch-status`, `confirmOrderDispatchedActivity`, or inbound marketplace `DISPATCHED` sync).
2. **COD & Conflict Guards:**
   - `createCourierShipmentActivity` and `POST /v1/shipments` both enforce `resolveCodAmountDue` (never blindly using `order.totalGross`) and reject orders with `metadata.marketplaceConflict` as non-retryable (`InvalidCodAmountError`, `MarketplaceConflictError`).
3. **Courier Idempotency & Duplicate Protection:**
   - Derive a stable idempotency key for shipment creation (e.g. `shipment:${orderId}:${packageIndex}`) and check both `(accountId, idempotencyKey)` (ignoring cancelled rows where `cancelledAt IS NOT NULL`) and any active non-cancelled shipment for `(accountId, orderId)` to prevent duplicate waybills on retries or concurrent requests. When recreating a shipment after cancellation, derive a workflow-scoped key (`${idempotencyKey}:${dispatchWorkflowId}`) so the new WzA `commandId` and `shipments` row do not collide with the cancelled attempt.
4. **Idempotent Cancellation:**
   - `cancelCourierShipmentActivity` must treat HTTP 404 / "already cancelled" as success.
5. **Explicit Compensation Failure Escalation & Dispatch Failure Propagation:**
   - Compensation failure must never be swallowed. If cancellation fails, call an activity to record `metadata.compensationFailure` in PostgreSQL for visible operator reconciliation in the UI.
   - `fulfillOrderWorkflow` records terminal failures onto the originating `outbox_events` row (`status = FAILED`, sanitized `lastError`) via `recordShipmentDispatchFailureActivity` (keyed by `workflowInfo().workflowId`), Allegro WzA deterministic 4xx client errors (`400`/`404`/`422`) persist `shipment_commands.status = ERROR` as non-retryable `AllegroWzaClientError`, and `apps/api` `getDispatchStatus` reconciles `PROCESSED` dispatches lacking a shipment against `TemporalWorkflowInspector` and `shipment_commands`.

---

## 5. Workflow-Level Pagination & Checkpoint Isolation

For high-volume synchronization, workflows must control the pagination loop page-by-page:

```typescript
let cursor: string | undefined = undefined;
do {
  const page = await fetchMarketplaceOrdersActivity({
    integrationId,
    sinceIso,
    cursor,
  });
  await persistOrdersActivity({ orders: page.orders });
  cursor = page.nextCursor;
} while (cursor);
```

- Each page creates a durable Temporal event checkpoint.
- If a worker restarts on page 5, execution resumes from page 5 without re-fetching pages 1 to 4.
- Datasets returned from individual activities must be bounded to keep history sizes small.

---

## 6. Inventory Synchronization & Monotonic Versioning

To prevent race conditions where an older inventory snapshot overwrites a newer one:

1. **Monotonic Checks:** Stock updates must verify `version` or `updatedAt` before applying updates to marketplace listings.
2. **Offer Stock Cap Persistence Safety:** `syncListingStock` always respects an existing persisted `product_listings.max_published_stock` (`Math.min(totalSellable, maxPublishedStock)` when non-null), even if `FEATURE_OFFER_MAX_STOCK` is later disabled, and only updates `lastSyncedStock` and `marketplace_offers.available_stock` after a successful marketplace API push.
3. **Order Item Purchase Cost Snapshots:** Inbound order ingestion snapshots `product_variants.purchase_price_gross` and `currency` onto newly inserted `order_items` (`unit_purchase_price_gross`, `unit_purchase_price_currency`) without overwriting existing historical snapshots.
4. **Activity Heartbeats:** Long-running inventory batch updates must configure `heartbeatTimeout` and call `Context.current().heartbeat()` periodically so Temporal detects hung workers.

---

## 7. Plugin-Driven Activities, Unified Errors & Outbox Typing

- `apps/temporal-worker/src/activities/context.ts` is the sole plugin registration site (`registerAllegroPlugins`, `registerInPostPlugins`).
- `activities/credentials.ts` uses `plugin.oauth`, `plugin.resolveBaseUrl`, and unified `IntegrationAuthenticationError` / `IntegrationAuthorizationError` classes from `@openbase/integrations-core` (non-retryable `IntegrationAuthorizationError` / `SchemaValidationError`, single forced refresh on `401`).
- `activities/webhooks.ts` classifies inbound events through `plugin.webhooks.classifyWebhookEvent` (`IGNORE`, `SYNC_ORDER`, `SYNC_OFFER`, `UPDATE_TRACKING`).
- `outbox/dispatcher.ts` models `ClaimedOutboxEvent` as a discriminated union over `OutboxEventType` with runtime validation per event type and uses Temporal SDK error classes instead of error message string matching.
- Order persistence in `activities/orders/` is decomposed into `persist-helpers.ts`, `persist-new.ts`, `persist-existing.ts`, and the `persist.ts` orchestrator.

---

## 8. Worker Lifecycle & Temporal Schedules

1. **Temporal Schedules:**
   - Recurring marketplace syncs must be registered via the Temporal Schedules API (`client.schedule.create(...)`), NOT implemented as infinite polling loops inside workers.
   - `apps/temporal-worker` reuses a shared lazily initialized Temporal client (closed cleanly in `closeActivityContext()` on shutdown), reconciles both order and offer sync schedules for all `ACTIVE` `MARKETPLACE` integrations on startup, and registers schedules explicitly on initial integration activation (`ensureSchedule: true` on `INITIAL` syncs) rather than re-checking schedules on every manual or scheduled run, using `ORDER_SYNC_INTERVAL_MINUTES` (default `5`) for orders and `max(10, ORDER_SYNC_INTERVAL_MINUTES * 2)` for offers.
   - `syncMarketplaceOffersWorkflow` ensures the offer sync schedule only when `ensureSchedule === true` on page `0`, passes `syncStartedAtIso` across paginated pages and `continueAsNew`, and runs `archiveMissingMarketplaceOffersActivity` after all pages succeed to mark previously fetched offers absent from the marketplace response as `ARCHIVED` (`availableStock: 0`) without removing `product_listings` links.
   - `syncOrdersWorkflow` uses durable `order_sync_runs` lifecycle activities (`startOrderSyncRunActivity`, `completeOrderSyncRunActivity`, `failOrderSyncRunActivity`) and processes each page inside a single `syncOrdersPageActivity` (fetch -> validate/map -> batched DB persistence & transactional inventory reservations -> atomic `order_sync_runs` counter update under `SELECT ... FOR UPDATE` guarded by `pages_processed = pageIndex`), passing only small cursors/counters through Temporal history and `continueAsNew` (zero order payloads or customer PII in workflow history). Scheduled ticks that overlap an active manual/initial run skip cleanly (`skipped: true`) without failing the schedule.
   - `apps/api` reconciles active `order_sync_runs` conditionally on status (`PENDING` against its linked `outbox_events` row and dispatched Temporal workflow, `RUNNING` against authoritative Temporal workflow execution state via `TemporalWorkflowInspector`), rather than relying on fixed wall-clock cutoffs.
   - `withFreshIntegrationCredentials` translates deterministic `SchemaValidationError` failures into non-retryable Temporal `ApplicationFailure` (`type: "SchemaValidationError"`) at the activity boundary while keeping transient network errors, timeouts, and Allegro 5xx responses retryable.
   - `syncOrdersPage` / `fetchMarketplaceOrders` uses `ORDER_SYNC_INITIAL_LOOKBACK_DAYS` (default `30`) when `lastSyncAt` is `null` and a 5-minute overlap buffer otherwise; `lastSyncAt` is updated via `markIntegrationSyncedActivity` only after all pages succeed.
   - `persistOrdersInTx` enforces OMS status ownership via `resolveInboundOrderStatus`: `PACKED`, `DISPATCHED`, and `RETURNED` are never regressed, and late marketplace `CANCELLED` events record a structured `metadata.marketplaceConflict` warning without duplicating entries.
   - `syncShipmentTrackingWorkflow` runs on schedule `sync-shipment-tracking-schedule` (`TRACKING_SYNC_INTERVAL_MINUTES`, default `10`) and orchestrates split activities (`reconcileMarketplaceTrackingActivity` for marketplace event/open-order reconciliation, external Allegro shipment deletion reconciliation via `reconcileCancelledAllegroShipments` marking removed `CREATED` shipments and `shipment_commands` as `CANCELLED`, and missing shipment backfill, and `syncCarrierTrackingBatchActivity` for provider-agnostic carrier tracking with cursor pagination `afterShipmentId` and bounded `continueAsNew` continuations), persisting `IN_TRANSIT`/`DELIVERED` progress and automatically transitioning `PACKED -> DISPATCHED` (running `fulfillOrderInventoryInTx`) on carrier `IN_TRANSIT` as well as `DISPATCHED -> DELIVERED` on `DELIVERED` atomically with `SELECT ... FOR UPDATE` and `audit_logs` via `persistShipmentTrackingProgressInTx`.
2. **Workflow ID Conventions:**
   - `sync-orders:${integrationId}` with `WorkflowIdReusePolicy.WORKFLOW_ID_REUSE_POLICY_ALLOW_DUPLICATE_FAILED_ONLY`.
   - `fulfill-order:${orderId}`.
3. **Embedded Outbox Dispatcher & Activity Organization:**
   - `apps/temporal-worker/src/outbox/dispatcher.ts` runs the transactional outbox polling loop directly inside the worker process (gracefully stopped on `SIGTERM`/`SIGINT`), cascading `DEAD_LETTER` outcomes to `order_sync_runs` and `marketplace_offer_sync_runs`.
   - Large activity modules are decomposed into focused subpackages while keeping entry points thin: `src/activities/orders/{types,status-resolution,runs,persist}.ts`, `src/activities/shipments/{types,helpers,direct-courier,persist,cancel,wza-create}.ts`, and `src/activities/offers/import-domain.ts`.
4. **Graceful Shutdown:**
   - Workers must listen for `SIGTERM` and `SIGINT` to stop the embedded outbox loop and complete in-flight activities or cancel cleanly before process exit.
