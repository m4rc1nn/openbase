import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  auditLogs,
  fulfillOrderInventoryInTx,
  inventoryReservations,
  orderItems,
  orders,
  orderStatusHistory,
  outboxEvents,
  products,
  productVariants,
  releaseOrderInventoryInTx,
  shipments,
  users,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import { escapeLikePattern } from "../lib/sql";
import {
  OrderStatus,
  OrderStatusGroup,
  parseFeatureFlagsFromEnv,
  parseOrderItemBundleSnapshot,
  toAuditActorType,
  type BatchUpdateOrderStatus,
  type BatchUpdateOrderStatusResponse,
  type FeatureFlags,
  type ListOrdersResponse,
  type OrderDetailResponse,
  type OrderEstimatedMarginSummary,
  type OrderListQuery,
  type OrderShipmentSummary,
  type OrderSummary,
  type UpdateOrderStatusRequest,
} from "@openbase/contracts";
import { NotFoundError } from "../lib/errors/domain-errors";
import { mapInventoryDomainError } from "../lib/inventory/errors";
import { assertValidOrderTransition } from "../lib/orders/status-machine";
import {
  findOrderIdsWithRecoverableWzaCommands,
  hasRecoverableWzaCommandForOrder,
  isShipmentLabelDownloadable,
} from "./shipments/wza-commands";

export interface OrdersService {
  listOrders(
    auth: AuthContext,
    query: OrderListQuery,
  ): Promise<ListOrdersResponse>;
  getOrderDetail(auth: AuthContext, id: string): Promise<OrderDetailResponse>;
  updateOrderStatus(
    auth: AuthContext,
    id: string,
    input: UpdateOrderStatusRequest,
    correlationId?: string,
  ): Promise<OrderSummary>;
  batchUpdateOrderStatus(
    auth: AuthContext,
    input: BatchUpdateOrderStatus,
    correlationId?: string,
  ): Promise<BatchUpdateOrderStatusResponse>;
}

import {
  computeOrderEstimatedMarginSummary,
  resolveOrderItemCosts,
  type ReservationVariantCostLink,
} from "./orders/cost-resolution";
import {
  resolveMissingOrderItemImages,
  type OrderItemImageInput,
  type OrderItemPreviewSummary,
} from "./orders/item-images";
import {
  buildStatusGroupCondition,
  computeOrderTabCounts,
  decodeOrdersCursor,
  effectiveOrderCreatedAtSql,
  encodeOrdersCursor,
  ORDER_STATUS_MAP,
  parseDateBoundary,
  resolveOrderEffectiveCreatedAt,
  toOrderSummary,
} from "./orders/queries-and-mappers";

export {
  decodeOrdersCursor,
  encodeOrdersCursor,
  resolveOrderEffectiveCreatedAt,
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createDrizzleOrdersService(
  db: DbClient,
  options?: {
    readonly getFeatureFlags?: () => FeatureFlags;
  },
): OrdersService {
  const getFeatureFlags =
    options?.getFeatureFlags ?? (() => parseFeatureFlagsFromEnv(process.env));
  return {
    async listOrders(
      auth: AuthContext,
      query: OrderListQuery,
    ): Promise<ListOrdersResponse> {
      const limit = query.limit ?? 50;
      const baseConditions: SQL[] = [
        eq(orders.accountId, auth.accountId),
        isNull(orders.deletedAt),
      ];

      if (query.paymentStatus) {
        baseConditions.push(eq(orders.paymentStatus, query.paymentStatus));
      }
      if (query.integrationId) {
        baseConditions.push(eq(orders.integrationId, query.integrationId));
      }
      if (query.search) {
        const pattern = `%${escapeLikePattern(query.search)}%`;
        const searchCondition = or(
          ilike(orders.externalOrderId, pattern),
          ilike(orders.customerName, pattern),
          ilike(orders.customerEmail, pattern),
          ilike(orders.customerPhone, pattern),
          sql`${orders.deliveryAddress}->>'phoneNumber' ILIKE ${pattern}`,
          ilike(orders.buyerLogin, pattern),
          sql`EXISTS (SELECT 1 FROM ${shipments} WHERE ${shipments.orderId} = ${orders.id} AND ${shipments.accountId} = ${orders.accountId} AND ${shipments.cancelledAt} IS NULL AND ${shipments.trackingNumber} ILIKE ${pattern})`,
          sql`EXISTS (SELECT 1 FROM ${orderItems} WHERE ${orderItems.orderId} = ${orders.id} AND (${orderItems.name} ILIKE ${pattern} OR ${orderItems.sku} ILIKE ${pattern} OR ${orderItems.ean} ILIKE ${pattern}))`,
        );
        if (searchCondition) {
          baseConditions.push(searchCondition);
        }
      }
      if (query.createdFrom) {
        const fromBoundary = parseDateBoundary(query.createdFrom, "start");
        baseConditions.push(
          sql`${effectiveOrderCreatedAtSql} >= ${fromBoundary.toISOString()}::timestamptz`,
        );
      }
      if (query.createdTo) {
        const toBoundary = parseDateBoundary(query.createdTo, "end");
        baseConditions.push(
          sql`${effectiveOrderCreatedAtSql} <= ${toBoundary.toISOString()}::timestamptz`,
        );
      }

      const conditions: SQL[] = [...baseConditions];
      if (query.status) {
        conditions.push(eq(orders.status, query.status));
      } else if (query.statusGroup) {
        conditions.push(buildStatusGroupCondition(query.statusGroup));
      }
      if (query.cursor) {
        const decoded = decodeOrdersCursor(query.cursor);
        const cursorTimestampIso = decoded.createdAt.toISOString();
        const cursorCondition = or(
          sql`${effectiveOrderCreatedAtSql} < ${cursorTimestampIso}::timestamptz`,
          and(
            sql`${effectiveOrderCreatedAtSql} = ${cursorTimestampIso}::timestamptz`,
            lt(orders.id, decoded.id),
          ),
        );
        if (cursorCondition) {
          conditions.push(cursorCondition);
        }
      }

      const [rows, statusCountRows] = await Promise.all([
        db
          .select()
          .from(orders)
          .where(and(...conditions))
          .orderBy(desc(effectiveOrderCreatedAtSql), desc(orders.id))
          .limit(limit + 1),
        !query.cursor
          ? db
              .select({
                status: orders.status,
                count: sql<number>`COUNT(*)::integer`,
              })
              .from(orders)
              .where(and(...baseConditions))
              .groupBy(orders.status)
          : Promise.resolve(null),
      ]);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && lastRow
          ? encodeOrdersCursor(
              resolveOrderEffectiveCreatedAt(lastRow),
              lastRow.id,
            )
          : null;

      const orderIds = pageRows.map((row) => row.id);
      const [shipmentRows, itemRows] =
        orderIds.length > 0
          ? await Promise.all([
              db
                .select()
                .from(shipments)
                .where(
                  and(
                    eq(shipments.accountId, auth.accountId),
                    inArray(shipments.orderId, orderIds),
                    isNull(shipments.cancelledAt),
                  ),
                )
                .orderBy(desc(shipments.createdAt)),
              db
                .select({
                  id: orderItems.id,
                  orderId: orderItems.orderId,
                  name: orderItems.name,
                  sku: orderItems.sku,
                  quantity: orderItems.quantity,
                  unitPriceGross: orderItems.unitPriceGross,
                  unitPurchasePriceGross: orderItems.unitPurchasePriceGross,
                  unitPurchasePriceCurrency:
                    orderItems.unitPurchasePriceCurrency,
                  imageUrl: orderItems.imageUrl,
                  metadata: orderItems.metadata,
                })
                .from(orderItems)
                .where(inArray(orderItems.orderId, orderIds))
                .orderBy(asc(orderItems.createdAt), asc(orderItems.id)),
            ])
          : [[], []];

      const shipmentByOrderId = new Map<string, OrderShipmentSummary>();
      const pendingLabelOrderIds: string[] = [];
      for (const s of shipmentRows) {
        if (!shipmentByOrderId.has(s.orderId)) {
          const hasLabel = isShipmentLabelDownloadable(s);
          shipmentByOrderId.set(s.orderId, {
            id: s.id,
            carrier: s.carrier,
            trackingNumber: s.trackingNumber,
            trackingUrl: s.trackingUrl,
            status: s.status,
            labelFormat: s.labelFormat,
            hasLabel,
          });
          if (!hasLabel && !s.cancelledAt) {
            pendingLabelOrderIds.push(s.orderId);
          }
        }
      }

      if (pendingLabelOrderIds.length > 0) {
        const recoverableOrderIds =
          await findOrderIdsWithRecoverableWzaCommands(
            db,
            auth.accountId,
            pendingLabelOrderIds,
          );
        for (const orderId of recoverableOrderIds) {
          const summary = shipmentByOrderId.get(orderId);
          if (summary) {
            shipmentByOrderId.set(orderId, {
              ...summary,
              hasLabel: true,
            });
          }
        }
      }

      const integrationIdByOrderId = new Map<string, string | null>(
        pageRows.map((row) => [row.id, row.integrationId ?? null]),
      );

      const allImageInputs: OrderItemImageInput[] = itemRows.map((item) => ({
        integrationId: integrationIdByOrderId.get(item.orderId) ?? null,
        sku: item.sku,
        imageUrl: item.imageUrl ?? null,
        metadata: item.metadata,
      }));

      const resolveItemImage =
        allImageInputs.length > 0
          ? await resolveMissingOrderItemImages(
              db,
              auth.accountId,
              allImageInputs,
            )
          : null;

      const itemsByOrderId = new Map<
        string,
        Array<{
          name: string;
          sku: string;
          quantity: number;
          unitPriceGross?: string;
          imageUrl: string | null;
        }>
      >();
      for (const item of itemRows) {
        const resolvedImageUrl = resolveItemImage
          ? resolveItemImage({
              integrationId: integrationIdByOrderId.get(item.orderId) ?? null,
              sku: item.sku,
              imageUrl: item.imageUrl ?? null,
              metadata: item.metadata,
            })
          : (item.imageUrl ?? null);
        const list = itemsByOrderId.get(item.orderId) ?? [];
        list.push({
          name: item.name,
          sku: item.sku,
          quantity: item.quantity,
          ...(item.unitPriceGross !== undefined
            ? { unitPriceGross: item.unitPriceGross }
            : {}),
          imageUrl: resolvedImageUrl,
        });
        itemsByOrderId.set(item.orderId, list);
      }

      const itemTotalsByOrderId = new Map<string, OrderItemPreviewSummary>();
      for (const [orderId, items] of itemsByOrderId.entries()) {
        itemTotalsByOrderId.set(orderId, {
          itemsCount: items.length,
          totalUnits: items.reduce((sum, it) => sum + it.quantity, 0),
          primaryItem: items[0] ?? null,
          itemsPreview: items,
        });
      }

      const includeMargin =
        getFeatureFlags().purchaseCost &&
        auth.scopes.includes("analytics:read");
      const estimatedMarginByOrderId = new Map<
        string,
        OrderEstimatedMarginSummary
      >();

      if (includeMargin && orderIds.length > 0 && itemRows.length > 0) {
        const orderCurrencyById = new Map<string, string>(
          pageRows.map((row) => [row.id, row.currency]),
        );
        const missingSnapshotOrderIds = Array.from(
          new Set(
            itemRows
              .filter(
                (item) =>
                  item.unitPurchasePriceGross === null ||
                  item.unitPurchasePriceGross === undefined,
              )
              .map((item) => item.orderId),
          ),
        );

        const reservationByOrderItemId = new Map<
          string,
          ReservationVariantCostLink & { readonly priority: number }
        >();
        if (missingSnapshotOrderIds.length > 0) {
          const reservationRows = await db
            .select({
              orderItemId: inventoryReservations.orderItemId,
              variantId: productVariants.id,
              productId: productVariants.productId,
              kind: productVariants.kind,
              purchasePriceGross: productVariants.purchasePriceGross,
              currency: productVariants.currency,
              status: inventoryReservations.status,
              updatedAt: inventoryReservations.updatedAt,
            })
            .from(inventoryReservations)
            .innerJoin(
              productVariants,
              and(
                eq(productVariants.accountId, inventoryReservations.accountId),
                eq(productVariants.id, inventoryReservations.variantId),
                isNull(productVariants.deletedAt),
              ),
            )
            .innerJoin(
              products,
              and(
                eq(products.accountId, productVariants.accountId),
                eq(products.id, productVariants.productId),
                isNull(products.deletedAt),
              ),
            )
            .where(
              and(
                eq(inventoryReservations.accountId, auth.accountId),
                inArray(inventoryReservations.orderId, missingSnapshotOrderIds),
              ),
            )
            .orderBy(desc(inventoryReservations.updatedAt));

          for (const link of reservationRows) {
            const priority =
              link.status === "ACTIVE"
                ? 3
                : link.status === "FULFILLED"
                  ? 2
                  : 1;
            const existing = reservationByOrderItemId.get(link.orderItemId);
            if (!existing || priority > existing.priority) {
              reservationByOrderItemId.set(link.orderItemId, {
                productId: link.productId,
                variantId: link.variantId,
                kind: link.kind,
                purchasePriceGross: link.purchasePriceGross,
                currency: link.currency,
                priority,
              });
            }
          }
        }

        const resolvedCosts = await resolveOrderItemCosts(
          db,
          auth.accountId,
          itemRows.map((item) => ({
            id: item.id,
            sku: item.sku,
            orderCurrency: orderCurrencyById.get(item.orderId) ?? "PLN",
            unitPurchasePriceGross: item.unitPurchasePriceGross ?? null,
            unitPurchasePriceCurrency: item.unitPurchasePriceCurrency ?? null,
            bundleSnapshot: parseOrderItemBundleSnapshot(item.metadata),
            reservationVariant: reservationByOrderItemId.get(item.id),
          })),
        );

        const rawItemsByOrderId = new Map<string, typeof itemRows>();
        for (const item of itemRows) {
          const list = rawItemsByOrderId.get(item.orderId) ?? [];
          list.push(item);
          rawItemsByOrderId.set(item.orderId, list);
        }

        for (const row of pageRows) {
          const orderLineRows = rawItemsByOrderId.get(row.id) ?? [];
          estimatedMarginByOrderId.set(
            row.id,
            computeOrderEstimatedMarginSummary(
              orderLineRows.map((item) => {
                const cost = resolvedCosts.get(item.id);
                return {
                  quantity: item.quantity,
                  unitPriceGross: item.unitPriceGross,
                  unitPurchasePriceGross: cost?.unitPurchasePriceGross ?? null,
                  unitPurchasePriceCurrency:
                    cost?.unitPurchasePriceCurrency ?? null,
                  purchasePriceSource: cost?.purchasePriceSource ?? null,
                };
              }),
              row.currency,
            ),
          );
        }
      }

      const tabCounts = statusCountRows
        ? computeOrderTabCounts(statusCountRows)
        : undefined;
      const totalCount = tabCounts
        ? query.status
          ? statusCountRows
              ?.filter((r) => r.status === query.status)
              .reduce((sum, r) => sum + (Number(r.count) || 0), 0)
          : query.statusGroup
            ? query.statusGroup === OrderStatusGroup.TO_SHIP
              ? tabCounts.toShip
              : query.statusGroup === OrderStatusGroup.UNPAID
                ? tabCounts.unpaid
                : query.statusGroup === OrderStatusGroup.DISPATCHED
                  ? tabCounts.dispatched
                  : query.statusGroup === OrderStatusGroup.DELIVERED
                    ? tabCounts.delivered
                    : tabCounts.cancelledReturned
            : tabCounts.all
        : undefined;

      return {
        data: pageRows.map((row) =>
          toOrderSummary(
            row,
            shipmentByOrderId.get(row.id) ?? null,
            itemTotalsByOrderId.get(row.id) ?? {
              itemsCount: 0,
              totalUnits: 0,
              primaryItem: null,
              itemsPreview: [],
            },
            estimatedMarginByOrderId.get(row.id),
          ),
        ),
        pageInfo: {
          nextCursor,
          hasMore,
          limit,
          ...(totalCount !== undefined ? { totalCount } : {}),
        },
        ...(tabCounts ? { counts: tabCounts } : {}),
      };
    },

    async getOrderDetail(
      auth: AuthContext,
      id: string,
    ): Promise<OrderDetailResponse> {
      const [order] = await db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.id, id),
            eq(orders.accountId, auth.accountId),
            isNull(orders.deletedAt),
          ),
        )
        .limit(1);

      if (!order) {
        throw new NotFoundError(`Order '${id}' was not found.`);
      }

      const [items, history, latestShipments, reservationLinks] =
        await Promise.all([
          db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
          db
            .select()
            .from(orderStatusHistory)
            .where(
              and(
                eq(orderStatusHistory.orderId, order.id),
                eq(orderStatusHistory.accountId, auth.accountId),
              ),
            )
            .orderBy(asc(orderStatusHistory.createdAt)),
          db
            .select()
            .from(shipments)
            .where(
              and(
                eq(shipments.orderId, order.id),
                eq(shipments.accountId, auth.accountId),
                isNull(shipments.cancelledAt),
              ),
            )
            .orderBy(desc(shipments.createdAt))
            .limit(1),
          db
            .select({
              orderItemId: inventoryReservations.orderItemId,
              variantId: productVariants.id,
              productId: productVariants.productId,
              kind: productVariants.kind,
              purchasePriceGross: productVariants.purchasePriceGross,
              currency: productVariants.currency,
              status: inventoryReservations.status,
              updatedAt: inventoryReservations.updatedAt,
            })
            .from(inventoryReservations)
            .innerJoin(
              productVariants,
              and(
                eq(productVariants.accountId, inventoryReservations.accountId),
                eq(productVariants.id, inventoryReservations.variantId),
                isNull(productVariants.deletedAt),
              ),
            )
            .innerJoin(
              products,
              and(
                eq(products.accountId, productVariants.accountId),
                eq(products.id, productVariants.productId),
                isNull(products.deletedAt),
              ),
            )
            .where(
              and(
                eq(inventoryReservations.accountId, auth.accountId),
                eq(inventoryReservations.orderId, order.id),
              ),
            )
            .orderBy(desc(inventoryReservations.updatedAt)),
        ]);

      const reservationPriority = (status: string): number => {
        if (status === "ACTIVE") return 3;
        if (status === "FULFILLED") return 2;
        return 1;
      };

      const itemRelationMap = new Map<
        string,
        ReservationVariantCostLink & {
          readonly priority: number;
        }
      >();
      for (const link of reservationLinks) {
        const priority = reservationPriority(link.status);
        const existing = itemRelationMap.get(link.orderItemId);
        if (!existing || priority > existing.priority) {
          itemRelationMap.set(link.orderItemId, {
            productId: link.productId,
            variantId: link.variantId,
            kind: link.kind,
            purchasePriceGross: link.purchasePriceGross,
            currency: link.currency,
            priority,
          });
        }
      }

      const latestShipment = latestShipments[0];
      let hasLabel = false;
      if (latestShipment) {
        hasLabel = isShipmentLabelDownloadable(latestShipment);
        if (!hasLabel && !latestShipment.cancelledAt) {
          hasLabel = await hasRecoverableWzaCommandForOrder(
            db,
            auth.accountId,
            order.id,
          );
        }
      }
      const shipmentSummary: OrderShipmentSummary | null = latestShipment
        ? {
            id: latestShipment.id,
            carrier: latestShipment.carrier,
            trackingNumber: latestShipment.trackingNumber,
            trackingUrl: latestShipment.trackingUrl,
            status: latestShipment.status,
            labelFormat: latestShipment.labelFormat,
            hasLabel,
          }
        : null;

      const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);
      const firstItem = items[0] ?? null;

      const userActorIds = Array.from(
        new Set(
          history
            .filter(
              (entry) =>
                entry.actorType === "USER" && UUID_REGEX.test(entry.actorId),
            )
            .map((entry) => entry.actorId),
        ),
      );

      const [resolveDetailItemImage, userRows] = await Promise.all([
        resolveMissingOrderItemImages(
          db,
          auth.accountId,
          items.map((item) => ({
            integrationId: order.integrationId,
            sku: item.sku,
            imageUrl: item.imageUrl,
            metadata: item.metadata,
          })),
        ),
        userActorIds.length > 0
          ? db
              .select({
                id: users.id,
                name: users.name,
                email: users.email,
              })
              .from(users)
              .where(
                and(
                  eq(users.accountId, auth.accountId),
                  inArray(users.id, userActorIds),
                ),
              )
          : Promise.resolve([]),
      ]);

      const actorNameById = new Map<string, string>();
      for (const user of userRows) {
        const displayName = user.name?.trim() || user.email;
        if (displayName) {
          actorNameById.set(user.id, displayName);
        }
      }

      const includeMargin =
        getFeatureFlags().purchaseCost &&
        auth.scopes.includes("analytics:read");

      const resolvedCosts =
        includeMargin && items.length > 0
          ? await resolveOrderItemCosts(
              db,
              auth.accountId,
              items.map((item) => ({
                id: item.id,
                sku: item.sku,
                orderCurrency: order.currency,
                unitPurchasePriceGross: item.unitPurchasePriceGross ?? null,
                unitPurchasePriceCurrency:
                  item.unitPurchasePriceCurrency ?? null,
                bundleSnapshot: parseOrderItemBundleSnapshot(item.metadata),
                reservationVariant: itemRelationMap.get(item.id),
              })),
            )
          : null;

      return {
        order: toOrderSummary(order, shipmentSummary, {
          itemsCount: items.length,
          totalUnits,
          primaryItem: firstItem
            ? {
                name: firstItem.name,
                sku: firstItem.sku,
                quantity: firstItem.quantity,
                imageUrl: resolveDetailItemImage({
                  integrationId: order.integrationId,
                  sku: firstItem.sku,
                  imageUrl: firstItem.imageUrl,
                  metadata: firstItem.metadata,
                }),
              }
            : null,
        }),
        items: items.map((item) => {
          const relation = itemRelationMap.get(item.id);
          const bundleSnapshot = parseOrderItemBundleSnapshot(item.metadata);
          const resolvedCost = resolvedCosts?.get(item.id);

          return {
            id: item.id,
            orderId: item.orderId,
            productId: relation?.productId ?? null,
            variantId: relation?.variantId ?? null,
            sku: item.sku,
            ean: item.ean,
            name: item.name,
            imageUrl: resolveDetailItemImage({
              integrationId: order.integrationId,
              sku: item.sku,
              imageUrl: item.imageUrl,
              metadata: item.metadata,
            }),
            quantity: item.quantity,
            unitPriceGross: item.unitPriceGross,
            unitPurchasePriceGross:
              resolvedCost?.unitPurchasePriceGross ?? null,
            unitPurchasePriceCurrency:
              resolvedCost?.unitPurchasePriceCurrency ?? null,
            purchasePriceSource: resolvedCost?.purchasePriceSource ?? null,
            vatRate: item.vatRate,
            bundleSnapshot,
            metadata: item.metadata,
            createdAt: item.createdAt.toISOString(),
          };
        }),
        statusHistory: history.map((entry) => ({
          id: entry.id,
          orderId: entry.orderId,
          accountId: entry.accountId,
          previousStatus:
            ORDER_STATUS_MAP[entry.previousStatus] ?? OrderStatus.NEW,
          newStatus: ORDER_STATUS_MAP[entry.newStatus] ?? OrderStatus.NEW,
          actorId: entry.actorId,
          actorType: entry.actorType,
          actorName: actorNameById.get(entry.actorId) ?? null,
          reason: entry.reason,
          correlationId: entry.correlationId,
          createdAt: entry.createdAt.toISOString(),
        })),
        shipment: shipmentSummary,
      };
    },

    async updateOrderStatus(
      auth: AuthContext,
      id: string,
      input: UpdateOrderStatusRequest,
      correlationId?: string,
    ): Promise<OrderSummary> {
      try {
        const updated = await db.transaction(async (tx) => {
          const [existing] = await tx
            .select()
            .from(orders)
            .where(
              and(
                eq(orders.id, id),
                eq(orders.accountId, auth.accountId),
                isNull(orders.deletedAt),
              ),
            )
            .for("update")
            .limit(1);

          if (!existing) {
            throw new NotFoundError(`Order '${id}' was not found.`);
          }

          const currentStatus =
            ORDER_STATUS_MAP[existing.status] ?? OrderStatus.NEW;
          assertValidOrderTransition(currentStatus, input.status);

          const actorType = auth.actorType === "user" ? "USER" : "API_KEY";

          if (
            currentStatus !== OrderStatus.DISPATCHED &&
            currentStatus !== OrderStatus.DELIVERED &&
            (input.status === OrderStatus.DISPATCHED ||
              input.status === OrderStatus.DELIVERED)
          ) {
            await fulfillOrderInventoryInTx(tx, {
              accountId: auth.accountId,
              orderId: id,
              actorId: auth.actorId,
              actorType,
            });
          } else if (
            currentStatus !== OrderStatus.CANCELLED &&
            input.status === OrderStatus.CANCELLED
          ) {
            await releaseOrderInventoryInTx(tx, {
              accountId: auth.accountId,
              orderId: id,
              reason: input.reason ?? "Order cancelled in OpenBase",
              actorId: auth.actorId,
              actorType,
            });
          }

          const now = new Date();
          const [row] = await tx
            .update(orders)
            .set({
              status: input.status,
              updatedAt: now,
            })
            .where(and(eq(orders.id, id), eq(orders.accountId, auth.accountId)))
            .returning();

          if (!row) {
            throw new NotFoundError(`Order '${id}' was not found.`);
          }

          await tx.insert(orderStatusHistory).values({
            orderId: id,
            accountId: auth.accountId,
            previousStatus: currentStatus,
            newStatus: input.status,
            actorId: auth.actorId,
            actorType,
            reason: input.reason ?? null,
            correlationId: correlationId ?? null,
          });

          await tx.insert(auditLogs).values({
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
            action: "ORDER_STATUS_UPDATED",
            resource: "order",
            resourceId: id,
            changes: {
              previousStatus: currentStatus,
              newStatus: input.status,
              reason: input.reason ?? null,
            },
          });

          await tx.insert(outboxEvents).values({
            accountId: auth.accountId,
            eventType: "orderStatusChanged",
            aggregateType: "order",
            aggregateId: id,
            deduplicationKey: `order-status:${id}:${currentStatus}:${input.status}:${now.getTime()}`,
            payload: {
              orderId: id,
              accountId: auth.accountId,
              previousStatus: currentStatus,
              newStatus: input.status,
              origin: "OPENBASE",
              correlationId: correlationId ?? null,
            },
          });

          return row;
        });

        return toOrderSummary(updated);
      } catch (err) {
        mapInventoryDomainError(err);
      }
    },

    async batchUpdateOrderStatus(
      auth: AuthContext,
      input: BatchUpdateOrderStatus,
      correlationId?: string,
    ): Promise<BatchUpdateOrderStatusResponse> {
      const sortedIds = [...new Set(input.orderIds)].sort();

      try {
        const updatedRows = await db.transaction(async (tx) => {
          const existingRows = await tx
            .select()
            .from(orders)
            .where(
              and(
                inArray(orders.id, sortedIds),
                eq(orders.accountId, auth.accountId),
                isNull(orders.deletedAt),
              ),
            )
            .orderBy(asc(orders.id))
            .for("update");

          if (existingRows.length !== sortedIds.length) {
            const foundIds = new Set(existingRows.map((r) => r.id));
            const missingIds = sortedIds.filter((id) => !foundIds.has(id));
            throw new NotFoundError(
              `Order(s) not found: ${missingIds.join(", ")}.`,
            );
          }

          for (const row of existingRows) {
            const currentStatus =
              ORDER_STATUS_MAP[row.status] ?? OrderStatus.NEW;
            assertValidOrderTransition(currentStatus, input.status);
          }

          const now = new Date();
          const historyActorType = toAuditActorType(auth.actorType);
          const auditActorType: "USER" | "SYSTEM" =
            auth.actorType === "user" ? "USER" : "SYSTEM";

          for (const row of existingRows) {
            const currentStatus =
              ORDER_STATUS_MAP[row.status] ?? OrderStatus.NEW;
            if (
              currentStatus !== OrderStatus.DISPATCHED &&
              currentStatus !== OrderStatus.DELIVERED &&
              (input.status === OrderStatus.DISPATCHED ||
                input.status === OrderStatus.DELIVERED)
            ) {
              await fulfillOrderInventoryInTx(tx, {
                accountId: auth.accountId,
                orderId: row.id,
                actorId: auth.actorId,
                actorType: historyActorType,
              });
            } else if (
              currentStatus !== OrderStatus.CANCELLED &&
              input.status === OrderStatus.CANCELLED
            ) {
              await releaseOrderInventoryInTx(tx, {
                accountId: auth.accountId,
                orderId: row.id,
                reason: input.reason ?? "Order batch-cancelled in OpenBase",
                actorId: auth.actorId,
                actorType: historyActorType,
              });
            }
          }

          const updated = await tx
            .update(orders)
            .set({
              status: input.status,
              updatedAt: now,
            })
            .where(
              and(
                inArray(orders.id, sortedIds),
                eq(orders.accountId, auth.accountId),
              ),
            )
            .returning();

          await tx.insert(orderStatusHistory).values(
            existingRows.map((row) => ({
              orderId: row.id,
              accountId: auth.accountId,
              previousStatus: row.status,
              newStatus: input.status,
              actorId: auth.actorId,
              actorType: historyActorType,
              reason: input.reason ?? null,
              correlationId: correlationId ?? null,
            })),
          );

          await tx.insert(auditLogs).values(
            existingRows.map((row) => ({
              accountId: auth.accountId,
              actorId: auth.actorId,
              actorType: auditActorType,
              action: "ORDER_STATUS_UPDATED",
              resource: "order",
              resourceId: row.id,
              changes: {
                previousStatus: row.status,
                newStatus: input.status,
                reason: input.reason ?? null,
                batch: true,
              },
            })),
          );

          await tx.insert(outboxEvents).values(
            existingRows.map((row) => ({
              accountId: auth.accountId,
              eventType: "orderStatusChanged" as const,
              aggregateType: "order",
              aggregateId: row.id,
              deduplicationKey: `order-status:${row.id}:${row.status}:${input.status}:${now.getTime()}`,
              payload: {
                orderId: row.id,
                accountId: auth.accountId,
                previousStatus: ORDER_STATUS_MAP[row.status],
                newStatus: input.status,
                origin: "OPENBASE" as const,
                correlationId: correlationId ?? null,
              },
            })),
          );

          return updated;
        });

        return {
          updatedCount: updatedRows.length,
          orders: updatedRows.map((row) => toOrderSummary(row)),
        };
      } catch (err) {
        mapInventoryDomainError(err);
      }
    },
  };
}
