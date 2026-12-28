import { eq, inArray, sql, type SQL } from "drizzle-orm";
import { orders } from "@openbase/database";
import {
  OrderStatus,
  OrderStatusGroup,
  PaymentStatus,
  extractOrderOperationalSignals,
  type OrderEstimatedMarginSummary,
  type OrderShipmentSummary,
  type OrderTabCounts,
  type OrderSummary,
} from "@openbase/contracts";
import { BadRequestError } from "../../lib/errors/domain-errors";
import type { OrderItemPreviewSummary } from "./item-images";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ORDER_STATUS_MAP: Readonly<
  Record<(typeof orders.$inferSelect)["status"], OrderStatus>
> = {
  NEW: OrderStatus.NEW,
  PAID: OrderStatus.PAID,
  PACKED: OrderStatus.PACKED,
  DISPATCHED: OrderStatus.DISPATCHED,
  DELIVERED: OrderStatus.DELIVERED,
  CANCELLED: OrderStatus.CANCELLED,
  RETURNED: OrderStatus.RETURNED,
};

export const PAYMENT_STATUS_MAP: Readonly<
  Record<(typeof orders.$inferSelect)["paymentStatus"], PaymentStatus>
> = {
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

export const effectiveOrderCreatedAtSql = sql<Date>`COALESCE(${orders.externalCreatedAt}, ${orders.createdAt})`;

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

export function toOrderSummary(
  row: typeof orders.$inferSelect,
  shipment: OrderShipmentSummary | null = null,
  itemTotals?: OrderItemPreviewSummary,
  estimatedMargin?: OrderEstimatedMarginSummary,
): OrderSummary {
  const signals = extractOrderOperationalSignals({
    buyerLogin: row.buyerLogin,
    deliveryMethod: row.deliveryMethod,
    dispatchDeadline: row.dispatchDeadline
      ? row.dispatchDeadline.toISOString()
      : null,
    invoiceAddress: row.invoiceAddress,
    metadata: row.metadata,
  });

  return {
    id: row.id,
    accountId: row.accountId,
    integrationId: row.integrationId,
    externalOrderId: row.externalOrderId,
    status: ORDER_STATUS_MAP[row.status],
    paymentStatus: PAYMENT_STATUS_MAP[row.paymentStatus],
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
          ...(itemTotals.itemsPreview !== undefined
            ? { itemsPreview: [...itemTotals.itemsPreview] }
            : {}),
        }
      : {}),
    ...(estimatedMargin !== undefined ? { estimatedMargin } : {}),
    buyerLogin: signals.buyerLogin,
    deliveryMethod: signals.deliveryMethod,
    hasInvoiceRequest: signals.hasInvoiceRequest,
    hasBuyerMessage: signals.hasBuyerMessage,
    buyerMessage: signals.buyerMessage,
    dispatchDeadline: signals.dispatchDeadline,
    metadata: (() => {
      const { inventoryWarnings, ...restMetadata } = row.metadata;
      return inventoryWarnings !== undefined
        ? { ...restMetadata, inventoryWarnings: [...inventoryWarnings] }
        : restMetadata;
    })(),
    externalCreatedAt: row.externalCreatedAt
      ? row.externalCreatedAt.toISOString()
      : null,
    shipment,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function buildStatusGroupCondition(group: OrderStatusGroup): SQL {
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

export function computeOrderTabCounts(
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

export function parseDateBoundary(
  value: string,
  boundary: "start" | "end",
): Date {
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
