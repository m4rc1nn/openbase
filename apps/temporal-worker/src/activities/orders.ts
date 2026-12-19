import { ApplicationFailure } from "@temporalio/activity";
import {
  and,
  eq,
  inArray,
  integrations,
  orderSyncRuns,
  sql,
} from "@openbase/database";
import { loadEnv } from "../config/env";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";
import {
  backfillMissingOrderStatusHistory,
  persistOrders,
  persistOrdersInTx,
} from "./orders/persist";
import {
  completeOrderSyncRun,
  ensureOrderSyncSchedule,
  failOrderSyncRun,
  markIntegrationSynced,
  recordOrderSyncPageProgress,
  startOrderSyncRun,
} from "./orders/runs";
import {
  ordersActivityLogger,
  resolveInboundOrderStatus,
  resolveOrderSyncSince,
  tryActivityHeartbeat,
} from "./orders/status-resolution";
import type {
  CompleteOrderSyncRunActivityInput,
  EnsureOrderSyncScheduleActivityInput,
  FailOrderSyncRunActivityInput,
  FetchMarketplaceOrdersActivityInput,
  FetchMarketplaceOrdersActivityOutput,
  MarkIntegrationSyncedActivityInput,
  StartOrderSyncRunActivityInput,
  StartOrderSyncRunActivityOutput,
  SyncOrdersPageActivityInput,
  SyncOrdersPageActivityOutput,
} from "./orders/types";

export * from "./orders/types";
export {
  backfillMissingOrderStatusHistory,
  completeOrderSyncRun,
  ensureOrderSyncSchedule,
  failOrderSyncRun,
  markIntegrationSynced,
  persistOrders,
  persistOrdersInTx,
  recordOrderSyncPageProgress,
  resolveInboundOrderStatus,
  resolveOrderSyncSince,
  startOrderSyncRun,
};

export async function fetchMarketplaceOrders(
  context: ActivityContext,
  input: FetchMarketplaceOrdersActivityInput,
): Promise<FetchMarketplaceOrdersActivityOutput> {
  const { db, vault, registry } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (!vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in activity context.",
      "VaultUnavailableError",
    );
  }

  if (!registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in activity context.",
      "RegistryUnavailableError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' was not found.`,
      "NotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active (current status: ${integration.status}).`,
      "InactiveIntegrationError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace provider '${integration.provider}' is not supported.`,
      "UnsupportedProviderError",
    );
  }

  const env = loadEnv();
  const since = resolveOrderSyncSince({
    explicitSinceIso: input.sinceIso,
    lastSyncAt: integration.lastSyncAt,
    initialLookbackDays: env.ORDER_SYNC_INITIAL_LOOKBACK_DAYS,
  });

  tryActivityHeartbeat({ stage: "fetch", cursor: input.cursor ?? "0" });

  const result = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => adapter.fetchOrders(decrypted, since, input.cursor),
  );

  tryActivityHeartbeat({
    stage: "fetched",
    count: result.orders.length,
    nextCursor: result.nextCursor ?? null,
  });

  return {
    orders: result.orders,
    nextCursor: result.nextCursor,
  };
}

/**
 * Persists a page of marketplace orders inside an existing database transaction
 * using batched lookups and bulk inserts while preserving exact tenant
 * isolation, OMS protected-status rules, and inventory reservation/release
 * transaction and locking semantics.

/**
 * Fetches, validates, maps, and persists one page of marketplace orders inside
 * a single activity so full order payloads and customer PII never enter
 * Temporal workflow history.
 *
 * Page progress counters are updated inside the same database transaction as
 * order persistence and guarded by `pages_processed === input.pageIndex` under
 * a row lock (`SELECT ... FOR UPDATE`) on `order_sync_runs`, guaranteeing
 * idempotency if the activity crashes after commit and is retried by Temporal.
 */
export async function syncOrdersPage(
  context: ActivityContext,
  input: SyncOrdersPageActivityInput,
): Promise<SyncOrdersPageActivityOutput> {
  const { db, vault, registry } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (!vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in activity context.",
      "VaultUnavailableError",
    );
  }

  if (!registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in activity context.",
      "RegistryUnavailableError",
    );
  }

  const pageStartMs = Date.now();
  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' was not found.`,
      "NotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active (current status: ${integration.status}).`,
      "InactiveIntegrationError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace provider '${integration.provider}' is not supported.`,
      "UnsupportedProviderError",
    );
  }

  const env = loadEnv();
  const since = resolveOrderSyncSince({
    explicitSinceIso: input.sinceIso,
    lastSyncAt: integration.lastSyncAt,
    initialLookbackDays: env.ORDER_SYNC_INITIAL_LOOKBACK_DAYS,
  });
  const resolvedSinceIso = since.toISOString();

  tryActivityHeartbeat({
    stage: "fetch",
    pageIndex: input.pageIndex,
    cursor: input.cursor ?? "0",
  });

  const apiStartMs = Date.now();
  const fetchedPage = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => adapter.fetchOrders(decrypted, since, input.cursor),
  );
  const allegroApiMs = Date.now() - apiStartMs;

  tryActivityHeartbeat({
    stage: "persist",
    pageIndex: input.pageIndex,
    fetchedCount: fetchedPage.orders.length,
  });

  const dbStartMs = Date.now();
  const txResult = await db.transaction(async (tx) => {
    if (input.syncRunId) {
      const [lockedRun] = await tx
        .select({
          id: orderSyncRuns.id,
          status: orderSyncRuns.status,
          pagesProcessed: orderSyncRuns.pagesProcessed,
          lastProcessedCursor: orderSyncRuns.lastProcessedCursor,
        })
        .from(orderSyncRuns)
        .where(
          and(
            eq(orderSyncRuns.id, input.syncRunId),
            eq(orderSyncRuns.integrationId, integration.id),
          ),
        )
        .for("update");

      // Idempotency guard: if this page already committed on a prior attempt
      // before an activity crash, skip re-persisting and double-counting.
      if (lockedRun && lockedRun.pagesProcessed > input.pageIndex) {
        return {
          persistedCount: 0,
          alreadyRecorded: true,
        };
      }
    }

    const persisted = await persistOrdersInTx(tx, fetchedPage.orders);

    if (input.syncRunId) {
      const now = new Date();
      await tx
        .update(orderSyncRuns)
        .set({
          fetchedCount: sql`${orderSyncRuns.fetchedCount} + ${fetchedPage.orders.length}`,
          persistedCount: sql`${orderSyncRuns.persistedCount} + ${persisted.persistedCount}`,
          pagesProcessed: sql`${orderSyncRuns.pagesProcessed} + 1`,
          lastProcessedCursor: fetchedPage.nextCursor ?? null,
          updatedAt: now,
        })
        .where(
          and(
            eq(orderSyncRuns.id, input.syncRunId),
            eq(orderSyncRuns.integrationId, integration.id),
            inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
            eq(orderSyncRuns.pagesProcessed, input.pageIndex),
          ),
        );
    }

    return {
      persistedCount: persisted.persistedCount,
      alreadyRecorded: false,
    };
  });

  const dbPersistMs = Date.now() - dbStartMs;
  const pageTotalMs = Date.now() - pageStartMs;

  ordersActivityLogger.info(
    {
      integrationId: integration.id,
      syncRunId: input.syncRunId ?? null,
      pageIndex: input.pageIndex,
      fetchedCount: txResult.alreadyRecorded ? 0 : fetchedPage.orders.length,
      persistedCount: txResult.persistedCount,
      hasMore: Boolean(fetchedPage.nextCursor),
      alreadyRecorded: txResult.alreadyRecorded,
      allegroApiMs,
      dbPersistMs,
      pageTotalMs,
    },
    "Synced marketplace orders page",
  );

  return {
    fetchedCount: txResult.alreadyRecorded ? 0 : fetchedPage.orders.length,
    persistedCount: txResult.persistedCount,
    nextCursor: fetchedPage.nextCursor,
    hasMore: Boolean(fetchedPage.nextCursor),
    resolvedSinceIso,
    alreadyRecorded: txResult.alreadyRecorded,
    metrics: {
      allegroApiMs,
      dbPersistMs,
      pageTotalMs,
    },
  };
}

export async function startOrderSyncRunActivity(
  input: StartOrderSyncRunActivityInput,
): Promise<StartOrderSyncRunActivityOutput> {
  return startOrderSyncRun(getActivityContext(), input);
}

export async function completeOrderSyncRunActivity(
  input: CompleteOrderSyncRunActivityInput,
): Promise<void> {
  return completeOrderSyncRun(getActivityContext(), input);
}

export async function failOrderSyncRunActivity(
  input: FailOrderSyncRunActivityInput,
): Promise<void> {
  return failOrderSyncRun(getActivityContext(), input);
}

export async function syncOrdersPageActivity(
  input: SyncOrdersPageActivityInput,
): Promise<SyncOrdersPageActivityOutput> {
  return syncOrdersPage(getActivityContext(), input);
}

export async function markIntegrationSyncedActivity(
  input: MarkIntegrationSyncedActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return markIntegrationSynced(context, input);
}

export async function ensureOrderSyncScheduleActivity(
  input: EnsureOrderSyncScheduleActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return ensureOrderSyncSchedule(context, input);
}
