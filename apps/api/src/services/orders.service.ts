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
  marketplaceOffers,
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
  extractOrderItemImageUrl,
  extractOrderItemOfferId,
  extractOrderOperationalSignals,
  OrderStatus,
  OrderStatusGroup,
  PaymentStatus,
  type BatchUpdateOrderStatus,
  type BatchUpdateOrderStatusResponse,
  type ListOrdersResponse,
  type OrderDetailResponse,
  type OrderListQuery,
  type OrderPrimaryItemPreview,
  type OrderShipmentSummary,
  type OrderSummary,
  type OrderTabCounts,
  type UpdateOrderStatusRequest,
} from "@openbase/contracts";
import { BadRequestError, NotFoundError } from "../lib/errors/domain-errors";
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

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ORDER_STATUS_MAP: Readonly<Record<string, OrderStatus>> = {
  NEW: OrderStatus.NEW,
  PAID: OrderStatus.PAID,
  PACKED: OrderStatus.PACKED,
  DISPATCHED: OrderStatus.DISPATCHED,
  DELIVERED: OrderStatus.DELIVERED,
  CANCELLED: OrderStatus.CANCELLED,
  RETURNED: OrderStatus.RETURNED,
};

const PAYMENT_STATUS_MAP: Readonly<Record<string, PaymentStatus>> = {
  UNPAID: PaymentStatus.UNPAID,
  PAID: PaymentStatus.PAID,
  CASH_ON_DELIVERY: PaymentStatus.CASH_ON_DELIVERY,
  REFUNDED: PaymentStatus.REFUNDED,
  PARTIALLY_REFUNDED: PaymentStatus.PARTIALLY_REFUNDED,
};

interface DecodedCursor {
  createdAt: Date;
  id: string;
}

export function resolveOrderEffectiveCreatedAt(order: {
  readonly externalCreatedAt: Date | null;
  readonly createdAt: Date;
}): Date {
  return order.externalCreatedAt ?? order.createdAt;
}

const effectiveOrderCreatedAtSql = sql<Date>`COALESCE(${orders.externalCreatedAt}, ${orders.createdAt})`;

export function encodeOrdersCursor(createdAt: Date, id: string): string {
  return Buffer.from(
    JSON.stringify({ createdAt: createdAt.toISOString(), id }),
    "utf8",
  ).toString("base64url");
}

export function decodeOrdersCursor(cursor: string): DecodedCursor {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      !("createdAt" in parsed) ||
      !("id" in parsed) ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.id !== "string" ||
      !UUID_REGEX.test(parsed.id)
    ) {
      throw new BadRequestError("Invalid pagination cursor format.");
    }

    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) {
      throw new BadRequestError("Invalid pagination cursor timestamp.");
    }

    return { createdAt, id: parsed.id };
  } catch (err) {
    if (err instanceof BadRequestError) {
      throw err;
    }
    throw new BadRequestError("Invalid pagination cursor.");
  }
}

interface OrderItemPreviewSummary {
  readonly itemsCount: number;
  readonly totalUnits: number;
  readonly primaryItem: OrderPrimaryItemPreview | null;
}

interface OrderItemImageInput {
  readonly integrationId: string | null;
  readonly sku: string;
  readonly imageUrl: string | null;
  readonly metadata: unknown;
}

function nonEmptyTrimmed(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveMissingOrderItemImages(
  db: DbClient,
  accountId: string,
  items: readonly OrderItemImageInput[],
): Promise<(item: OrderItemImageInput) => string | null> {
  const missingItems = items.filter(
    (item) => nonEmptyTrimmed(item.imageUrl) === null,
  );
  if (missingItems.length === 0) {
    return (item) => nonEmptyTrimmed(item.imageUrl);
  }

  const offerIds = new Set<string>();
  const integrationIds = new Set<string>();
  const skus = new Set<string>();

  for (const item of missingItems) {
    if (extractOrderItemImageUrl(item.metadata) !== null) {
      continue;
    }
    const offerId = extractOrderItemOfferId(item.metadata);
    if (offerId !== null) {
      offerIds.add(offerId);
      const integrationId = nonEmptyTrimmed(item.integrationId);
      if (integrationId !== null) {
        integrationIds.add(integrationId);
      }
    }
    const sku = nonEmptyTrimmed(item.sku);
    if (sku !== null) {
      skus.add(sku);
    }
  }

  const [offerRows, variantRows] = await Promise.all([
    offerIds.size > 0
      ? db
          .select({
            integrationId: marketplaceOffers.integrationId,
            externalOfferId: marketplaceOffers.externalOfferId,
            imageUrl: marketplaceOffers.imageUrl,
          })
          .from(marketplaceOffers)
          .where(
            and(
              eq(marketplaceOffers.accountId, accountId),
              ...(integrationIds.size > 0
                ? [
                    inArray(marketplaceOffers.integrationId, [
                      ...integrationIds,
                    ]),
                  ]
                : []),
              inArray(marketplaceOffers.externalOfferId, [...offerIds]),
            ),
          )
      : Promise.resolve([]),
    skus.size > 0
      ? db
          .select({
            sku: productVariants.sku,
            variantImageUrl: productVariants.imageUrl,
            productImageUrl: products.imageUrl,
          })
          .from(productVariants)
          .innerJoin(
            products,
            and(
              eq(products.id, productVariants.productId),
              eq(products.accountId, productVariants.accountId),
              isNull(products.deletedAt),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, accountId),
              isNull(productVariants.deletedAt),
              inArray(productVariants.sku, [...skus]),
            ),
          )
      : Promise.resolve([]),
  ]);

  const offerImageByScopedKey = new Map<string, string>();
  const offerImageByExternalId = new Map<string, string>();
  for (const row of offerRows) {
    const img = nonEmptyTrimmed(row.imageUrl);
    if (img === null) {
      continue;
    }
    offerImageByScopedKey.set(
      `${row.integrationId}:${row.externalOfferId}`,
      img,
    );
    if (!offerImageByExternalId.has(row.externalOfferId)) {
      offerImageByExternalId.set(row.externalOfferId, img);
    }
  }

  const variantImageBySku = new Map<string, string>();
  for (const row of variantRows) {
    const img =
      nonEmptyTrimmed(row.variantImageUrl) ??
      nonEmptyTrimmed(row.productImageUrl);
    if (img !== null && !variantImageBySku.has(row.sku)) {
      variantImageBySku.set(row.sku, img);
    }
  }

  return (item: OrderItemImageInput): string | null => {
    const direct = nonEmptyTrimmed(item.imageUrl);
    if (direct !== null) {
      return direct;
    }
    const metaImg = extractOrderItemImageUrl(item.metadata);
    if (metaImg !== null) {
      return metaImg;
    }
    const offerId = extractOrderItemOfferId(item.metadata);
    if (offerId !== null) {
      if (item.integrationId !== null) {
        const scoped = offerImageByScopedKey.get(
          `${item.integrationId}:${offerId}`,
        );
        if (scoped !== undefined) {
          return scoped;
        }
      }
      const unscoped = offerImageByExternalId.get(offerId);
      if (unscoped !== undefined) {
        return unscoped;
      }
    }
    const sku = nonEmptyTrimmed(item.sku);
    if (sku !== null) {
      const variantImg = variantImageBySku.get(sku);
      if (variantImg !== undefined) {
        return variantImg;
      }
    }
    return null;
  };
}

function toOrderSummary(
  row: typeof orders.$inferSelect,
  shipment: OrderShipmentSummary | null = null,
  itemTotals?: OrderItemPreviewSummary,
): OrderSummary {
  const signals = extractOrderOperationalSignals({
    invoiceAddress: row.invoiceAddress,
    metadata: row.metadata,
  });

  return {
    id: row.id,
    accountId: row.accountId,
    integrationId: row.integrationId,
    externalOrderId: row.externalOrderId,
    status: ORDER_STATUS_MAP[row.status] ?? OrderStatus.NEW,
    paymentStatus:
      PAYMENT_STATUS_MAP[row.paymentStatus] ?? PaymentStatus.UNPAID,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    customerPhone: row.customerPhone,
    deliveryAddress: row.deliveryAddress,
    invoiceAddress: row.invoiceAddress,
    pickupPointId: row.pickupPointId,
    totalGross: row.totalGross,
    currency: row.currency,
    ...(itemTotals
      ? {
          itemsCount: itemTotals.itemsCount,
          totalUnits: itemTotals.totalUnits,
          primaryItem: itemTotals.primaryItem,
        }
      : {}),
    buyerLogin: signals.buyerLogin,
    deliveryMethod: signals.deliveryMethod,
    hasInvoiceRequest: signals.hasInvoiceRequest,
    hasBuyerMessage: signals.hasBuyerMessage,
    buyerMessage: signals.buyerMessage,
    dispatchDeadline: signals.dispatchDeadline,
    metadata: row.metadata,
    externalCreatedAt: row.externalCreatedAt
      ? row.externalCreatedAt.toISOString()
      : null,
    shipment,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function buildStatusGroupCondition(group: OrderStatusGroup): SQL {
  switch (group) {
    case OrderStatusGroup.TO_SHIP:
      return inArray(orders.status, [OrderStatus.PAID, OrderStatus.PACKED]);
    case OrderStatusGroup.UNPAID:
      return eq(orders.status, OrderStatus.NEW);
    case OrderStatusGroup.DISPATCHED:
      return eq(orders.status, OrderStatus.DISPATCHED);
    case OrderStatusGroup.DELIVERED:
      return eq(orders.status, OrderStatus.DELIVERED);
    case OrderStatusGroup.CANCELLED_RETURNED:
      return inArray(orders.status, [
        OrderStatus.CANCELLED,
        OrderStatus.RETURNED,
      ]);
  }
}

function computeOrderTabCounts(
  rows: readonly { readonly status: string; readonly count: number }[],
): OrderTabCounts {
  let all = 0;
  let toShip = 0;
  let unpaid = 0;
  let dispatched = 0;
  let delivered = 0;
  let cancelledReturned = 0;

  for (const row of rows) {
    const count = Number(row.count) || 0;
    all += count;
    if (row.status === OrderStatus.PAID || row.status === OrderStatus.PACKED) {
      toShip += count;
    } else if (row.status === OrderStatus.NEW) {
      unpaid += count;
    } else if (row.status === OrderStatus.DISPATCHED) {
      dispatched += count;
    } else if (row.status === OrderStatus.DELIVERED) {
      delivered += count;
    } else if (
      row.status === OrderStatus.CANCELLED ||
      row.status === OrderStatus.RETURNED
    ) {
      cancelledReturned += count;
    }
  }

  return {
    all,
    toShip,
    unpaid,
    dispatched,
    delivered,
    cancelledReturned,
  };
}

function parseDateBoundary(value: string, boundary: "start" | "end"): Date {
  const iso =
    /^\d{4}-\d{2}-\d{2}$/.test(value) && boundary === "end"
      ? `${value}T23:59:59.999Z`
      : /^\d{4}-\d{2}-\d{2}$/.test(value) && boundary === "start"
        ? `${value}T00:00:00.000Z`
        : value;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestError(`Invalid date filter '${value}'.`);
  }
  return parsed;
}

export function createDrizzleOrdersService(db: DbClient): OrdersService {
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
          sql`${orders.metadata}->>'allegroBuyerLogin' ILIKE ${pattern}`,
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
                  orderId: orderItems.orderId,
                  name: orderItems.name,
                  sku: orderItems.sku,
                  quantity: orderItems.quantity,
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

      const primaryItemByOrderId = new Map<
        string,
        {
          orderId: string;
          sku: string;
          imageUrl: string | null;
          metadata: unknown;
        }
      >();
      const itemTotalsByOrderId = new Map<string, OrderItemPreviewSummary>();
      for (const item of itemRows) {
        const current = itemTotalsByOrderId.get(item.orderId);
        if (!current) {
          primaryItemByOrderId.set(item.orderId, {
            orderId: item.orderId,
            sku: item.sku,
            imageUrl: item.imageUrl ?? null,
            metadata: item.metadata,
          });
          itemTotalsByOrderId.set(item.orderId, {
            itemsCount: 1,
            totalUnits: item.quantity,
            primaryItem: {
              name: item.name,
              sku: item.sku,
              quantity: item.quantity,
              imageUrl: item.imageUrl ?? null,
            },
          });
        } else {
          itemTotalsByOrderId.set(item.orderId, {
            itemsCount: current.itemsCount + 1,
            totalUnits: current.totalUnits + item.quantity,
            primaryItem: current.primaryItem,
          });
        }
      }

      const primaryImageInputs: OrderItemImageInput[] = [];
      for (const primary of primaryItemByOrderId.values()) {
        primaryImageInputs.push({
          integrationId: integrationIdByOrderId.get(primary.orderId) ?? null,
          sku: primary.sku,
          imageUrl: primary.imageUrl,
          metadata: primary.metadata,
        });
      }

      if (primaryImageInputs.length > 0) {
        const resolvePrimaryImage = await resolveMissingOrderItemImages(
          db,
          auth.accountId,
          primaryImageInputs,
        );
        for (const primary of primaryItemByOrderId.values()) {
          const summary = itemTotalsByOrderId.get(primary.orderId);
          if (summary?.primaryItem) {
            const resolvedImageUrl = resolvePrimaryImage({
              integrationId:
                integrationIdByOrderId.get(primary.orderId) ?? null,
              sku: primary.sku,
              imageUrl: primary.imageUrl,
              metadata: primary.metadata,
            });
            itemTotalsByOrderId.set(primary.orderId, {
              ...summary,
              primaryItem: {
                ...summary.primaryItem,
                imageUrl: resolvedImageUrl,
              },
            });
          }
        }
      }

      return {
        data: pageRows.map((row) =>
          toOrderSummary(
            row,
            shipmentByOrderId.get(row.id) ?? null,
            itemTotalsByOrderId.get(row.id) ?? {
              itemsCount: 0,
              totalUnits: 0,
              primaryItem: null,
            },
          ),
        ),
        pageInfo: {
          nextCursor,
          hasMore,
          limit,
        },
        ...(statusCountRows
          ? { counts: computeOrderTabCounts(statusCountRows) }
          : {}),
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
        {
          productId: string;
          variantId: string;
          purchasePriceGross: string | null;
          currency: string;
          priority: number;
        }
      >();
      for (const link of reservationLinks) {
        const priority = reservationPriority(link.status);
        const existing = itemRelationMap.get(link.orderItemId);
        if (!existing || priority > existing.priority) {
          itemRelationMap.set(link.orderItemId, {
            productId: link.productId,
            variantId: link.variantId,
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
          const hasSnapshot = item.unitPurchasePriceGross !== null;
          const hasFallback =
            !hasSnapshot &&
            relation !== undefined &&
            relation.purchasePriceGross !== null;
          const unitPurchasePriceGross = hasSnapshot
            ? item.unitPurchasePriceGross
            : hasFallback
              ? relation.purchasePriceGross
              : null;
          const unitPurchasePriceCurrency = hasSnapshot
            ? (item.unitPurchasePriceCurrency ?? order.currency)
            : hasFallback
              ? relation.currency
              : null;
          const purchasePriceSource = hasSnapshot
            ? ("SNAPSHOT" as const)
            : hasFallback
              ? ("VARIANT_FALLBACK" as const)
              : null;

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
            unitPurchasePriceGross,
            unitPurchasePriceCurrency,
            purchasePriceSource,
            vatRate: item.vatRate,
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
          const historyActorType =
            auth.actorType === "user" ? "USER" : "API_KEY";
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
              eventType: "orderStatusChanged",
              aggregateType: "order",
              aggregateId: row.id,
              deduplicationKey: `order-status:${row.id}:${row.status}:${input.status}:${now.getTime()}`,
              payload: {
                orderId: row.id,
                accountId: auth.accountId,
                previousStatus: row.status,
                newStatus: input.status,
                origin: "OPENBASE",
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
