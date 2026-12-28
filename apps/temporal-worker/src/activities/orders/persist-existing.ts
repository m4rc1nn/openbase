import {
  extractMarketplaceFulfillmentStatus,
  OrderStatus,
  type AuditActorType,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  and,
  eq,
  fulfillOrderInventoryInTx,
  inArray,
  InventoryDomainError,
  orderItems,
  orders,
  orderStatusHistory,
  releaseOrderInventoryInTx,
  reserveOrderInventoryInTx,
} from "@openbase/database";
import {
  parseOptionalDispatchDeadline,
  type OrderCatalogResolvers,
} from "./persist-helpers";
import {
  mergeOrderMetadataWithConflict,
  resolveInboundOrderStatus,
  tryActivityHeartbeat,
} from "./status-resolution";
import type { DbTransaction } from "./types";

export interface ExistingOrderSummary {
  readonly id: string;
  readonly externalOrderId: string;
  readonly status: (typeof orders.$inferSelect)["status"];
  readonly metadata: (typeof orders.$inferSelect)["metadata"];
  readonly externalCreatedAt: Date | null;
}

export async function persistExistingOrdersInTx(
  tx: DbTransaction,
  params: {
    readonly existingPairs: ReadonlyArray<{
      readonly order: CreateOrderRequest;
      readonly existing: ExistingOrderSummary;
    }>;
    readonly accountId: string | undefined;
    readonly marketplaceLabel: string;
    readonly now: Date;
    readonly nowIso: string;
    readonly catalog: OrderCatalogResolvers;
  },
): Promise<string[]> {
  const { existingPairs, accountId, marketplaceLabel, now, nowIso, catalog } =
    params;
  if (existingPairs.length === 0) {
    return [];
  }

  const insertedIds: string[] = [];
  const resolvedPairs = existingPairs.map(({ order, existing }) => {
    const resolution = resolveInboundOrderStatus(
      existing.status,
      order.status,
      nowIso,
    );
    const mergedMetadata = mergeOrderMetadataWithConflict(
      existing.metadata,
      order.metadata,
      resolution.conflict,
    );
    return { order, existing, resolution, mergedMetadata };
  });

  const activeExistingOrderIds = resolvedPairs
    .filter(
      ({ resolution }) =>
        resolution.status === OrderStatus.NEW ||
        resolution.status === OrderStatus.PAID,
    )
    .map(({ existing }) => existing.id);

  const existingItemsByOrderId = new Map<
    string,
    Array<typeof orderItems.$inferSelect>
  >();
  if (activeExistingOrderIds.length > 0) {
    const existingItemRows = await tx
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, activeExistingOrderIds));
    for (const row of existingItemRows) {
      const list = existingItemsByOrderId.get(row.orderId) ?? [];
      list.push(row);
      existingItemsByOrderId.set(row.orderId, list);
    }
  }

  const existingOrderIds = resolvedPairs.map(({ existing }) => existing.id);
  const existingHistoryRows =
    accountId && existingOrderIds.length > 0
      ? await tx
          .select({ orderId: orderStatusHistory.orderId })
          .from(orderStatusHistory)
          .where(
            and(
              eq(orderStatusHistory.accountId, accountId),
              inArray(orderStatusHistory.orderId, existingOrderIds),
            ),
          )
      : [];
  const orderIdsWithHistory = new Set(
    existingHistoryRows
      .map((row) => row.orderId)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );

  const statusHistoryBatch: Array<{
    orderId: string;
    accountId: string;
    previousStatus: (typeof orderStatusHistory.$inferInsert)["previousStatus"];
    newStatus: (typeof orderStatusHistory.$inferInsert)["newStatus"];
    actorId: string;
    actorType: AuditActorType;
    reason: string;
  }> = [];

  for (let idx = 0; idx < resolvedPairs.length; idx += 1) {
    const entry = resolvedPairs[idx];
    if (!entry) continue;
    if (idx % 20 === 0) {
      tryActivityHeartbeat({ stage: "update-existing", processed: idx });
    }

    const { order, existing, resolution, mergedMetadata } = entry;

    const incomingExternalCreatedAt = order.externalCreatedAt
      ? new Date(order.externalCreatedAt)
      : null;
    const shouldUpdateExternalCreatedAt =
      incomingExternalCreatedAt !== null &&
      !Number.isNaN(incomingExternalCreatedAt.getTime()) &&
      (existing.externalCreatedAt === null ||
        (existing.externalCreatedAt instanceof Date &&
          incomingExternalCreatedAt.getTime() <
            existing.externalCreatedAt.getTime()));

    await tx
      .update(orders)
      .set({
        status: resolution.status,
        paymentStatus: order.paymentStatus,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        customerPhone: order.customerPhone || null,
        buyerLogin: mergedMetadata.buyerLogin ?? null,
        deliveryMethod: mergedMetadata.deliveryMethod ?? null,
        dispatchDeadline: parseOptionalDispatchDeadline(
          mergedMetadata.dispatchDeadline,
        ),
        deliveryAddress: order.deliveryAddress,
        invoiceAddress: order.invoiceAddress || null,
        pickupPointId: order.pickupPointId || null,
        totalGross: String(order.totalGross),
        currency: order.currency || "PLN",
        metadata: mergedMetadata,
        ...(shouldUpdateExternalCreatedAt && incomingExternalCreatedAt
          ? { externalCreatedAt: incomingExternalCreatedAt }
          : {}),
        updatedAt: now,
      })
      .where(eq(orders.id, existing.id));

    if (resolution.changed) {
      statusHistoryBatch.push({
        orderId: existing.id,
        accountId: order.accountId,
        previousStatus: existing.status,
        newStatus: resolution.status,
        actorId: "sync-orders",
        actorType: "WORKFLOW",
        reason: `${marketplaceLabel} sync updated status from ${existing.status} to ${resolution.status}.`,
      });
    } else if (resolution.conflict) {
      const prevConflict = existing.metadata?.marketplaceConflict;
      const isDuplicateConflict =
        prevConflict !== undefined &&
        prevConflict.type === resolution.conflict.type &&
        prevConflict.existingStatus === resolution.conflict.existingStatus &&
        prevConflict.incomingStatus === resolution.conflict.incomingStatus;

      if (!isDuplicateConflict) {
        statusHistoryBatch.push({
          orderId: existing.id,
          accountId: order.accountId,
          previousStatus: existing.status,
          newStatus: existing.status,
          actorId: "sync-orders",
          actorType: "WORKFLOW",
          reason: `${marketplaceLabel} reported ${resolution.conflict.incomingStatus} while order was already ${existing.status}.`,
        });
      }
    } else if (!orderIdsWithHistory.has(existing.id)) {
      const rawFulfillment = extractMarketplaceFulfillmentStatus(
        order.metadata,
      );
      const fulfillmentSuffix = rawFulfillment
        ? ` (marketplace status: ${rawFulfillment})`
        : "";
      statusHistoryBatch.push({
        orderId: existing.id,
        accountId: order.accountId,
        previousStatus: resolution.status,
        newStatus: resolution.status,
        actorId: "sync-orders",
        actorType: "WORKFLOW",
        reason: `Order synced from ${marketplaceLabel} with status ${resolution.status}${fulfillmentSuffix}.`,
      });
    }

    insertedIds.push(existing.id);

    if (
      resolution.status === OrderStatus.CANCELLED &&
      existing.status !== OrderStatus.CANCELLED
    ) {
      await releaseOrderInventoryInTx(tx, {
        accountId: order.accountId,
        orderId: existing.id,
        reason: "Inbound marketplace order cancelled.",
        actorId: "sync-orders",
        actorType: "WORKFLOW",
      });
    } else if (
      (resolution.status === OrderStatus.DISPATCHED ||
        resolution.status === OrderStatus.DELIVERED) &&
      existing.status !== OrderStatus.DISPATCHED &&
      existing.status !== OrderStatus.DELIVERED
    ) {
      try {
        await fulfillOrderInventoryInTx(tx, {
          accountId: order.accountId,
          orderId: existing.id,
          actorId: "sync-orders",
          actorType: "WORKFLOW",
        });
      } catch (err) {
        if (err instanceof InventoryDomainError) {
          const existingWarnings = Array.isArray(
            mergedMetadata.inventoryWarnings,
          )
            ? mergedMetadata.inventoryWarnings
            : [];
          const updatedMetadata = {
            ...mergedMetadata,
            inventoryWarnings: [
              ...existingWarnings,
              {
                code: err.code,
                message: err.message,
                detectedAt: nowIso,
              },
            ],
          };
          await tx
            .update(orders)
            .set({ metadata: updatedMetadata, updatedAt: now })
            .where(eq(orders.id, existing.id));
        } else {
          throw err;
        }
      }
    } else if (
      resolution.status === OrderStatus.NEW ||
      resolution.status === OrderStatus.PAID
    ) {
      const orderExistingItems = existingItemsByOrderId.get(existing.id) ?? [];
      const existingBySku = new Map(orderExistingItems.map((r) => [r.sku, r]));
      const syncedItemsForReservation: Array<{
        orderItemId: string;
        sku: string;
        ean: string | null;
        externalOfferId: string | null;
        quantity: number;
      }> = [];

      for (const incomingItem of order.items ?? []) {
        const incomingOfferId = incomingItem.metadata?.externalOfferId ?? null;
        const match = existingBySku.get(incomingItem.sku);
        if (match) {
          if (
            match.quantity !== incomingItem.quantity ||
            match.name !== incomingItem.name ||
            match.ean !== (incomingItem.ean || null)
          ) {
            await tx
              .update(orderItems)
              .set({
                ean: incomingItem.ean || null,
                name: incomingItem.name,
                quantity: incomingItem.quantity,
                unitPriceGross: String(incomingItem.unitPriceGross),
                vatRate: String(incomingItem.vatRate ?? "23.00"),
                metadata: incomingItem.metadata || {},
              })
              .where(eq(orderItems.id, match.id));
          }
          syncedItemsForReservation.push({
            orderItemId: match.id,
            sku: incomingItem.sku,
            ean: incomingItem.ean || null,
            externalOfferId: incomingOfferId,
            quantity: incomingItem.quantity,
          });
        } else {
          const purchaseCost = catalog.resolveItemPurchaseCost(incomingItem);
          const [insertedItem] = await tx
            .insert(orderItems)
            .values({
              orderId: existing.id,
              sku: incomingItem.sku,
              ean: incomingItem.ean || null,
              name: incomingItem.name,
              imageUrl: catalog.resolveItemImageUrl(incomingItem),
              quantity: incomingItem.quantity,
              unitPriceGross: String(incomingItem.unitPriceGross),
              unitPurchasePriceGross: purchaseCost.unitPurchasePriceGross,
              unitPurchasePriceCurrency: purchaseCost.unitPurchasePriceCurrency,
              vatRate: String(incomingItem.vatRate ?? "23.00"),
              metadata: incomingItem.metadata || {},
            })
            .returning({
              id: orderItems.id,
              sku: orderItems.sku,
              ean: orderItems.ean,
              quantity: orderItems.quantity,
            });
          if (insertedItem) {
            syncedItemsForReservation.push({
              orderItemId: insertedItem.id,
              sku: insertedItem.sku,
              ean: insertedItem.ean,
              externalOfferId: incomingOfferId,
              quantity: insertedItem.quantity,
            });
          }
        }
      }

      if (syncedItemsForReservation.length > 0) {
        const { warnings } = await reserveOrderInventoryInTx(tx, {
          accountId: order.accountId,
          integrationId: order.integrationId,
          orderId: existing.id,
          items: syncedItemsForReservation,
          actorId: "sync-orders",
          actorType: "WORKFLOW",
        });
        if (warnings.length > 0) {
          await tx
            .update(orders)
            .set({
              metadata: {
                ...mergedMetadata,
                inventoryWarnings: warnings.map((w) => ({ ...w })),
              },
              updatedAt: now,
            })
            .where(eq(orders.id, existing.id));
        }
      }
    }
  }

  if (statusHistoryBatch.length > 0) {
    await tx.insert(orderStatusHistory).values(statusHistoryBatch);
  }

  return insertedIds;
}
