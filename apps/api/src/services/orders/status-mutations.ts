import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  auditLogs,
  fulfillOrderInventoryInTx,
  orders,
  orderStatusHistory,
  outboxEvents,
  releaseOrderInventoryInTx,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  OrderStatus,
  toAuditActorType,
  type BatchUpdateOrderStatus,
  type BatchUpdateOrderStatusResponse,
  type OrderSummary,
  type UpdateOrderStatusRequest,
} from "@openbase/contracts";
import { NotFoundError } from "../../lib/errors/domain-errors";
import { mapInventoryDomainError } from "../../lib/inventory/errors";
import { assertValidOrderTransition } from "../../lib/orders/status-machine";
import { ORDER_STATUS_MAP, toOrderSummary } from "./queries-and-mappers";

export async function updateOrderStatusOperation(
  db: DbClient,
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
}

export async function batchUpdateOrderStatusOperation(
  db: DbClient,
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
        const currentStatus = ORDER_STATUS_MAP[row.status] ?? OrderStatus.NEW;
        assertValidOrderTransition(currentStatus, input.status);
      }

      const now = new Date();
      const historyActorType = toAuditActorType(auth.actorType);
      const auditActorType: "USER" | "SYSTEM" =
        auth.actorType === "user" ? "USER" : "SYSTEM";

      for (const row of existingRows) {
        const currentStatus = ORDER_STATUS_MAP[row.status] ?? OrderStatus.NEW;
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
}
