import {
  extractMarketplaceFulfillmentStatus,
  extractOrderItemOfferId,
  OrderStatus,
  type AuditActorType,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  eq,
  orderItems,
  orders,
  orderStatusHistory,
  reserveOrderInventoryInTx,
} from "@openbase/database";
import {
  parseOptionalDispatchDeadline,
  type OrderCatalogResolvers,
} from "./persist-helpers";
import { tryActivityHeartbeat } from "./status-resolution";
import type { DbTransaction } from "./types";

export async function persistNewOrdersInTx(
  tx: DbTransaction,
  params: {
    readonly newOrders: readonly CreateOrderRequest[];
    readonly marketplaceLabel: string;
    readonly now: Date;
    readonly catalog: OrderCatalogResolvers;
  },
): Promise<string[]> {
  const { newOrders, marketplaceLabel, now, catalog } = params;
  if (newOrders.length === 0) {
    return [];
  }

  const insertedIds: string[] = [];
  const insertedOrders = await tx
    .insert(orders)
    .values(
      newOrders.map((order) => ({
        accountId: order.accountId,
        integrationId: order.integrationId,
        externalOrderId: order.externalOrderId,
        status: order.status,
        paymentStatus: order.paymentStatus,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        customerPhone: order.customerPhone || null,
        buyerLogin: order.metadata?.buyerLogin ?? null,
        deliveryMethod: order.metadata?.deliveryMethod ?? null,
        dispatchDeadline: parseOptionalDispatchDeadline(
          order.metadata?.dispatchDeadline,
        ),
        deliveryAddress: order.deliveryAddress,
        invoiceAddress: order.invoiceAddress || null,
        pickupPointId: order.pickupPointId || null,
        totalGross: String(order.totalGross),
        currency: order.currency || "PLN",
        metadata: order.metadata || {},
        externalCreatedAt: order.externalCreatedAt
          ? new Date(order.externalCreatedAt)
          : null,
        updatedAt: now,
      })),
    )
    .returning({
      id: orders.id,
      externalOrderId: orders.externalOrderId,
    });

  const insertedIdByExternalId = new Map<string, string>();
  for (let i = 0; i < insertedOrders.length; i += 1) {
    const row = insertedOrders[i];
    if (!row) continue;
    insertedIds.push(row.id);
    const extKey = row.externalOrderId ?? newOrders[i]?.externalOrderId;
    if (extKey) {
      insertedIdByExternalId.set(extKey, row.id);
    }
  }

  const newOrderHistoryEntries: Array<{
    orderId: string;
    accountId: string;
    previousStatus: (typeof orderStatusHistory.$inferInsert)["previousStatus"];
    newStatus: (typeof orderStatusHistory.$inferInsert)["newStatus"];
    actorId: string;
    actorType: AuditActorType;
    reason: string;
  }> = [];

  for (const order of newOrders) {
    const orderId = insertedIdByExternalId.get(order.externalOrderId);
    if (!orderId) continue;
    const rawFulfillment = extractMarketplaceFulfillmentStatus(order.metadata);
    const fulfillmentSuffix = rawFulfillment
      ? ` (marketplace status: ${rawFulfillment})`
      : "";
    newOrderHistoryEntries.push({
      orderId,
      accountId: order.accountId,
      previousStatus: order.status,
      newStatus: order.status,
      actorId: "sync-orders",
      actorType: "WORKFLOW",
      reason: `Order imported from ${marketplaceLabel} with status ${order.status}${fulfillmentSuffix}.`,
    });
  }

  if (newOrderHistoryEntries.length > 0) {
    await tx.insert(orderStatusHistory).values(newOrderHistoryEntries);
  }

  const bulkItemValues: Array<{
    orderId: string;
    sku: string;
    ean: string | null;
    name: string;
    imageUrl: string | null;
    quantity: number;
    unitPriceGross: string;
    unitPurchasePriceGross: string | null;
    unitPurchasePriceCurrency: string | null;
    vatRate: string;
    metadata: Record<string, unknown>;
  }> = [];

  for (const order of newOrders) {
    const orderId = insertedIdByExternalId.get(order.externalOrderId);
    if (!orderId || !order.items || order.items.length === 0) {
      continue;
    }
    for (const item of order.items) {
      const purchaseCost = catalog.resolveItemPurchaseCost(item);
      bulkItemValues.push({
        orderId,
        sku: item.sku,
        ean: item.ean || null,
        name: item.name,
        imageUrl: catalog.resolveItemImageUrl(item),
        quantity: item.quantity,
        unitPriceGross: String(item.unitPriceGross),
        unitPurchasePriceGross: purchaseCost.unitPurchasePriceGross,
        unitPurchasePriceCurrency: purchaseCost.unitPurchasePriceCurrency,
        vatRate: String(item.vatRate ?? "23.00"),
        metadata: item.metadata || {},
      });
    }
  }

  const insertedItemsByOrderId = new Map<
    string,
    Array<{
      id: string;
      sku: string;
      ean: string | null;
      quantity: number;
      metadata: Record<string, unknown>;
    }>
  >();

  if (bulkItemValues.length > 0) {
    const insertedItems = await tx
      .insert(orderItems)
      .values(bulkItemValues)
      .returning({
        id: orderItems.id,
        orderId: orderItems.orderId,
        sku: orderItems.sku,
        ean: orderItems.ean,
        quantity: orderItems.quantity,
        metadata: orderItems.metadata,
      });

    for (const itemRow of insertedItems) {
      const list = insertedItemsByOrderId.get(itemRow.orderId) ?? [];
      list.push(itemRow);
      insertedItemsByOrderId.set(itemRow.orderId, list);
    }
  }

  for (let i = 0; i < newOrders.length; i += 1) {
    const order = newOrders[i];
    if (!order) continue;
    if (order.status !== OrderStatus.NEW && order.status !== OrderStatus.PAID) {
      continue;
    }
    const orderId = insertedIdByExternalId.get(order.externalOrderId);
    if (!orderId) continue;
    const orderItemRows = insertedItemsByOrderId.get(orderId) ?? [];
    if (orderItemRows.length === 0) continue;

    if (i % 20 === 0) {
      tryActivityHeartbeat({ stage: "reserve-new", processed: i });
    }

    const { warnings } = await reserveOrderInventoryInTx(tx, {
      accountId: order.accountId,
      integrationId: order.integrationId,
      orderId,
      items: orderItemRows.map((row) => ({
        orderItemId: row.id,
        sku: row.sku,
        ean: row.ean,
        externalOfferId: extractOrderItemOfferId(row.metadata),
        quantity: row.quantity,
      })),
      actorId: "sync-orders",
      actorType: "WORKFLOW",
    });

    if (warnings.length > 0) {
      await tx
        .update(orders)
        .set({
          metadata: {
            ...order.metadata,
            inventoryWarnings: warnings.map((w) => ({ ...w })),
          },
          updatedAt: now,
        })
        .where(eq(orders.id, orderId));
    }
  }

  return insertedIds;
}
