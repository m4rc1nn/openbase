import { ApplicationFailure } from "@temporalio/activity";
import {
  extractMarketplaceFulfillmentStatus,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  and,
  eq,
  inArray,
  integrations,
  isNull,
  notExists,
  orders,
  orderStatusHistory,
  type DbClient,
} from "@openbase/database";
import type { ActivityContext } from "../context";
import {
  persistExistingOrdersInTx,
  type ExistingOrderSummary,
} from "./persist-existing";
import { loadOrderCatalogResolversInTx } from "./persist-helpers";
import { persistNewOrdersInTx } from "./persist-new";
import type {
  DbTransaction,
  PersistOrdersActivityInput,
  PersistOrdersActivityOutput,
} from "./types";

export async function persistOrdersInTx(
  tx: DbTransaction,
  inputOrders: readonly CreateOrderRequest[],
): Promise<PersistOrdersActivityOutput> {
  if (inputOrders.length === 0) {
    return { persistedCount: 0, insertedIds: [] };
  }

  const dedupedByExternalId = new Map<string, CreateOrderRequest>();
  for (const order of inputOrders) {
    dedupedByExternalId.set(order.externalOrderId, order);
  }
  const pageOrders = [...dedupedByExternalId.values()];

  const now = new Date();
  const nowIso = now.toISOString();
  const accountId = pageOrders[0]?.accountId;
  const integrationId = pageOrders[0]?.integrationId;

  let marketplaceLabel = "marketplace";
  if (accountId && integrationId) {
    const integrationRows = await tx
      .select({ provider: integrations.provider })
      .from(integrations)
      .where(
        and(
          eq(integrations.id, integrationId),
          eq(integrations.accountId, accountId),
        ),
      );
    const rawProvider = integrationRows[0]?.provider;
    if (typeof rawProvider === "string" && rawProvider.trim().length > 0) {
      const normalized = rawProvider.trim().toLowerCase();
      marketplaceLabel =
        normalized.charAt(0).toUpperCase() + normalized.slice(1);
    }
  }

  const catalog = await loadOrderCatalogResolversInTx(
    tx,
    accountId,
    integrationId,
    pageOrders,
  );

  const externalOrderIds = pageOrders.map((order) => order.externalOrderId);
  const existingOrderRows =
    accountId && integrationId && externalOrderIds.length > 0
      ? await tx
          .select({
            id: orders.id,
            externalOrderId: orders.externalOrderId,
            status: orders.status,
            metadata: orders.metadata,
            externalCreatedAt: orders.externalCreatedAt,
          })
          .from(orders)
          .where(
            and(
              eq(orders.accountId, accountId),
              eq(orders.integrationId, integrationId),
              inArray(orders.externalOrderId, externalOrderIds),
            ),
          )
      : [];

  const existingByExternalId = new Map(
    existingOrderRows.map((row) => [row.externalOrderId, row]),
  );

  const newOrders: CreateOrderRequest[] = [];
  const existingPairs: Array<{
    order: CreateOrderRequest;
    existing: ExistingOrderSummary;
  }> = [];

  for (const order of pageOrders) {
    const match = existingByExternalId.get(order.externalOrderId);
    if (match) {
      existingPairs.push({ order, existing: match });
    } else {
      newOrders.push(order);
    }
  }

  const insertedNewIds = await persistNewOrdersInTx(tx, {
    newOrders,
    marketplaceLabel,
    now,
    catalog,
  });

  const updatedExistingIds = await persistExistingOrdersInTx(tx, {
    existingPairs,
    accountId,
    marketplaceLabel,
    now,
    nowIso,
    catalog,
  });

  const insertedIds = [...insertedNewIds, ...updatedExistingIds];
  return {
    persistedCount: insertedIds.length,
    insertedIds,
  };
}

export async function persistOrders(
  context: ActivityContext,
  input: PersistOrdersActivityInput,
): Promise<PersistOrdersActivityOutput> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (input.orders.length === 0) {
    return { persistedCount: 0, insertedIds: [] };
  }

  return db.transaction(async (tx) => persistOrdersInTx(tx, input.orders));
}

export async function backfillMissingOrderStatusHistory(
  db: DbClient,
): Promise<number> {
  const BATCH_SIZE = 500;
  let totalInserted = 0;

  while (true) {
    const missingOrders = await db
      .select({
        id: orders.id,
        accountId: orders.accountId,
        status: orders.status,
        metadata: orders.metadata,
        externalCreatedAt: orders.externalCreatedAt,
        createdAt: orders.createdAt,
        provider: integrations.provider,
      })
      .from(orders)
      .leftJoin(
        integrations,
        and(
          eq(integrations.id, orders.integrationId),
          eq(integrations.accountId, orders.accountId),
        ),
      )
      .where(
        and(
          isNull(orders.deletedAt),
          notExists(
            db
              .select({ id: orderStatusHistory.id })
              .from(orderStatusHistory)
              .where(
                and(
                  eq(orderStatusHistory.orderId, orders.id),
                  eq(orderStatusHistory.accountId, orders.accountId),
                ),
              ),
          ),
        ),
      )
      .limit(BATCH_SIZE);

    if (missingOrders.length === 0) {
      break;
    }

    const values = missingOrders.map((row) => {
      const rawProvider = row.provider?.trim().toLowerCase();
      const providerLabel =
        rawProvider && rawProvider.length > 0
          ? rawProvider.charAt(0).toUpperCase() + rawProvider.slice(1)
          : "marketplace";
      const rawFulfillment = extractMarketplaceFulfillmentStatus(row.metadata);
      const fulfillmentSuffix = rawFulfillment
        ? ` (marketplace status: ${rawFulfillment})`
        : "";

      return {
        orderId: row.id,
        accountId: row.accountId,
        previousStatus: row.status,
        newStatus: row.status,
        actorId: "sync-orders",
        actorType: "WORKFLOW" as const,
        reason: `Order imported from ${providerLabel} with status ${row.status}${fulfillmentSuffix}.`,
        createdAt: row.externalCreatedAt ?? row.createdAt,
      };
    });

    await db.insert(orderStatusHistory).values(values);
    totalInserted += values.length;

    if (missingOrders.length < BATCH_SIZE) {
      break;
    }
  }

  return totalInserted;
}
