import { ApplicationFailure } from "@temporalio/activity";
import {
  OrderStatus,
  isMarketplaceManagedShipmentSource,
} from "@openbase/contracts";
import {
  and,
  auditLogs,
  eq,
  integrations,
  orders,
  orderStatusHistory,
  outboxEvents,
} from "@openbase/database";
import { isRecord } from "@openbase/integrations-core";
import type { ActivityContext } from "../context";
import { withFreshIntegrationCredentials } from "../credentials";
import { sanitizeDispatchFailureMessage } from "./helpers";
import type {
  PersistShipmentDetailsActivityInput,
  RecordCompensationFailureActivityInput,
  RecordShipmentDispatchFailureActivityInput,
  UpdateMarketplaceFulfillmentActivityInput,
} from "./types";

export async function persistShipmentDetails(
  context: ActivityContext,
  input: PersistShipmentDetailsActivityInput,
): Promise<void> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in persistShipmentDetails.",
      "DatabaseUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    throw ApplicationFailure.nonRetryable(
      `Order '${input.orderId}' not found.`,
      "OrderNotFoundError",
    );
  }

  await db.transaction(async (tx) => {
    if (order.status !== "PACKED") {
      await tx
        .update(orders)
        .set({
          status: "PACKED",
          updatedAt: new Date(),
        })
        .where(eq(orders.id, order.id));

      await tx.insert(orderStatusHistory).values({
        orderId: order.id,
        accountId: order.accountId,
        previousStatus: order.status,
        newStatus: "PACKED",
        actorId: "temporal-worker",
        actorType: "WORKFLOW",
        reason: `Shipment ${input.shipment.shipmentId} created via ${input.shipment.carrier}`,
      });
    }

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "SHIPMENT_CREATED",
      resource: "order",
      resourceId: order.id,
      changes: {
        shipmentId: input.shipment.shipmentId,
        trackingNumber: input.shipment.trackingNumber,
        carrier: input.shipment.carrier,
        labelFormat: input.shipment.labelFormat,
      },
    });
  });
}

export async function updateMarketplaceFulfillment(
  context: ActivityContext,
  input: UpdateMarketplaceFulfillmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in updateMarketplaceFulfillment.",
      "ContextUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    throw ApplicationFailure.nonRetryable(
      `Order '${input.orderId}' not found.`,
      "OrderNotFoundError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, order.accountId),
      ),
    );

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace integration '${order.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  const shouldAttachTracking = !isMarketplaceManagedShipmentSource(
    input.shipmentSource,
  );

  await withFreshIntegrationCredentials(db, vault, integration, (decrypted) =>
    adapter.updateOrderStatus(
      decrypted,
      order.externalOrderId,
      OrderStatus.PACKED,
      shouldAttachTracking ? input.trackingNumber : undefined,
      shouldAttachTracking ? input.carrier : undefined,
    ),
  );

  // Label creation + attaching tracking number leaves the order in PACKED state
  // (READY_FOR_SHIPMENT on Allegro). Transition to DISPATCHED and inventory
  // fulfillment happen strictly when the parcel is actually handed to the carrier.
  await db.transaction(async (tx) => {
    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "MARKETPLACE_TRACKING_ATTACHED",
      resource: "order",
      resourceId: order.id,
      changes: {
        trackingNumber: input.trackingNumber,
        carrier: input.carrier,
        orderStatus: order.status,
      },
    });
  });
}

export async function recordCompensationFailure(
  context: ActivityContext,
  input: RecordCompensationFailureActivityInput,
): Promise<void> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in recordCompensationFailure.",
      "DatabaseUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    return;
  }

  const metadata = isRecord(order.metadata) ? order.metadata : {};

  await db.transaction(async (tx) => {
    await tx
      .update(orders)
      .set({
        metadata: {
          ...metadata,
          compensationFailure: {
            shipmentId: input.shipmentId,
            error: input.error,
            occurredAt: input.occurredAt,
          },
        },
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "COMPENSATION_FAILED",
      resource: "order",
      resourceId: order.id,
      changes: {
        shipmentId: input.shipmentId,
        error: input.error,
        occurredAt: input.occurredAt,
      },
    });
  });
}

/**
 * Persists a terminal shipment workflow failure onto the originating outbox event
 * so the packing UI immediately surfaces the carrier/validation error instead of polling indefinitely.
 */
export async function recordShipmentDispatchFailure(
  context: ActivityContext,
  input: RecordShipmentDispatchFailureActivityInput,
): Promise<void> {
  if (!context.db) {
    return;
  }
  const sanitizedError = sanitizeDispatchFailureMessage(input.errorMessage);
  await context.db
    .update(outboxEvents)
    .set({
      status: "FAILED",
      lastError: sanitizedError,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(outboxEvents.deduplicationKey, input.workflowId),
        eq(outboxEvents.eventType, "fulfillOrderWorkflow"),
        eq(outboxEvents.aggregateId, input.orderId),
      ),
    );
}
