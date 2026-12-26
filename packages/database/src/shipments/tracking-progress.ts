import { and, eq, isNull, ne } from "drizzle-orm";
import {
  mapCarrierTrackingToShipmentStatus,
  OrderStatus,
  type AuditActorType,
  type ShipmentStatus,
} from "@openbase/contracts";
import type { DbClient } from "../client";
import {
  fulfillOrderInventoryInTx,
  type DbExecutor,
} from "../inventory/domain";
import { auditLogs } from "../schema/audit-logs";
import { orders } from "../schema/orders";
import { orderStatusHistory } from "../schema/order-status-history";
import { shipments } from "../schema/shipments";

export interface PersistShipmentTrackingProgressParams {
  readonly accountId: string;
  readonly shipmentId: string;
  readonly orderId: string;
  readonly currentShipmentStatus: ShipmentStatus;
  readonly trackingCode: string;
  readonly isDelivered: boolean;
  readonly actorId: string;
  readonly actorType: AuditActorType;
  readonly reason?: string;
  readonly now?: Date;
}

export interface PersistShipmentTrackingProgressResult {
  readonly nextShipmentStatus: "IN_TRANSIT" | "DELIVERED" | null;
  readonly shipmentUpdated: boolean;
  readonly orderDispatched: boolean;
  readonly orderDelivered: boolean;
}

export async function persistShipmentTrackingProgressInTx(
  tx: DbExecutor,
  params: PersistShipmentTrackingProgressParams,
): Promise<PersistShipmentTrackingProgressResult> {
  const nextStatus = mapCarrierTrackingToShipmentStatus(
    params.currentShipmentStatus,
    params.trackingCode,
    params.isDelivered,
  );
  if (!nextStatus) {
    return {
      nextShipmentStatus: null,
      shipmentUpdated: false,
      orderDispatched: false,
      orderDelivered: false,
    };
  }

  const now = params.now ?? new Date();

  // Lock the parent order first to prevent concurrent tracking sync / status transitions
  // from racing on order status or inserting duplicate order_status_history rows.
  const [lockedOrder] = await tx
    .select({ id: orders.id, status: orders.status })
    .from(orders)
    .where(
      and(
        eq(orders.id, params.orderId),
        eq(orders.accountId, params.accountId),
      ),
    )
    .for("update")
    .limit(1);

  const [updatedShipment] = await tx
    .update(shipments)
    .set({ status: nextStatus, updatedAt: now })
    .where(
      and(
        eq(shipments.id, params.shipmentId),
        eq(shipments.accountId, params.accountId),
        isNull(shipments.cancelledAt),
        ne(shipments.status, "CANCELLED"),
      ),
    )
    .returning({ id: shipments.id });

  const shipmentUpdated = Boolean(updatedShipment);
  let orderDispatched = false;
  let currentOrderStatus = lockedOrder?.status;

  if (lockedOrder && currentOrderStatus === OrderStatus.PACKED) {
    const [dispatchedOrder] = await tx
      .update(orders)
      .set({ status: OrderStatus.DISPATCHED, updatedAt: now })
      .where(
        and(
          eq(orders.id, params.orderId),
          eq(orders.accountId, params.accountId),
          eq(orders.status, OrderStatus.PACKED),
        ),
      )
      .returning({ id: orders.id });

    if (dispatchedOrder) {
      await fulfillOrderInventoryInTx(tx, {
        accountId: params.accountId,
        orderId: params.orderId,
        actorId: params.actorId,
        actorType: params.actorType,
      });

      const dispatchedReason =
        params.reason ?? "Parcel scanned in transit by carrier.";

      await tx.insert(orderStatusHistory).values({
        orderId: params.orderId,
        accountId: params.accountId,
        previousStatus: OrderStatus.PACKED,
        newStatus: OrderStatus.DISPATCHED,
        actorId: params.actorId,
        actorType: params.actorType,
        reason: dispatchedReason,
      });

      await tx.insert(auditLogs).values({
        accountId: params.accountId,
        actorId: params.actorId,
        actorType: params.actorType,
        action: "ORDER_STATUS_UPDATED",
        resource: "order",
        resourceId: params.orderId,
        changes: {
          previousStatus: OrderStatus.PACKED,
          newStatus: OrderStatus.DISPATCHED,
          source: "carrier_tracking",
          shipmentId: params.shipmentId,
        },
      });

      orderDispatched = true;
      currentOrderStatus = OrderStatus.DISPATCHED;
    }
  }

  if (nextStatus !== "DELIVERED" || !lockedOrder) {
    return {
      nextShipmentStatus: nextStatus,
      shipmentUpdated,
      orderDispatched,
      orderDelivered: false,
    };
  }

  const activeOrderShipments = await tx
    .select({ id: shipments.id, status: shipments.status })
    .from(shipments)
    .where(
      and(
        eq(shipments.orderId, params.orderId),
        eq(shipments.accountId, params.accountId),
        isNull(shipments.cancelledAt),
        ne(shipments.status, "CANCELLED"),
      ),
    );

  const allDelivered =
    activeOrderShipments.length > 0 &&
    activeOrderShipments.every((s) => s.status === "DELIVERED");

  if (!allDelivered || currentOrderStatus !== OrderStatus.DISPATCHED) {
    return {
      nextShipmentStatus: nextStatus,
      shipmentUpdated,
      orderDispatched,
      orderDelivered: false,
    };
  }

  const [deliveredOrder] = await tx
    .update(orders)
    .set({ status: OrderStatus.DELIVERED, updatedAt: now })
    .where(
      and(
        eq(orders.id, params.orderId),
        eq(orders.accountId, params.accountId),
        eq(orders.status, OrderStatus.DISPATCHED),
      ),
    )
    .returning({ id: orders.id });

  if (!deliveredOrder) {
    return {
      nextShipmentStatus: nextStatus,
      shipmentUpdated,
      orderDispatched,
      orderDelivered: false,
    };
  }

  const reason =
    params.reason ?? "All packages delivered according to carrier tracking.";

  await tx.insert(orderStatusHistory).values({
    orderId: params.orderId,
    accountId: params.accountId,
    previousStatus: OrderStatus.DISPATCHED,
    newStatus: OrderStatus.DELIVERED,
    actorId: params.actorId,
    actorType: params.actorType,
    reason,
  });

  await tx.insert(auditLogs).values({
    accountId: params.accountId,
    actorId: params.actorId,
    actorType: params.actorType,
    action: "ORDER_STATUS_UPDATED",
    resource: "order",
    resourceId: params.orderId,
    changes: {
      previousStatus: OrderStatus.DISPATCHED,
      newStatus: OrderStatus.DELIVERED,
      source: "carrier_tracking",
      shipmentId: params.shipmentId,
    },
  });

  return {
    nextShipmentStatus: nextStatus,
    shipmentUpdated,
    orderDispatched,
    orderDelivered: true,
  };
}

export async function persistShipmentTrackingProgress(
  db: DbClient,
  params: PersistShipmentTrackingProgressParams,
): Promise<PersistShipmentTrackingProgressResult> {
  const nextStatus = mapCarrierTrackingToShipmentStatus(
    params.currentShipmentStatus,
    params.trackingCode,
    params.isDelivered,
  );
  if (!nextStatus) {
    return {
      nextShipmentStatus: null,
      shipmentUpdated: false,
      orderDispatched: false,
      orderDelivered: false,
    };
  }

  return db.transaction((tx) =>
    persistShipmentTrackingProgressInTx(tx, params),
  );
}
