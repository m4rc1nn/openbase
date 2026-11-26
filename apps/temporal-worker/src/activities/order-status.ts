import { ApplicationFailure } from "@temporalio/activity";
import { OrderStatus, type OrderStatusChangeOrigin } from "@openbase/contracts";
import { and, eq, integrations, orders } from "@openbase/database";
import { getActivityContext, type ActivityContext } from "./context";

export interface PropagateOrderStatusActivityInput {
  orderId: string;
  accountId: string;
  previousStatus: OrderStatus;
  newStatus: OrderStatus;
  origin?: OrderStatusChangeOrigin;
}

export interface PropagateOrderStatusResult {
  propagated: boolean;
  reason: string;
}

const OUTBOUND_SYNC_STATUSES: ReadonlySet<OrderStatus> = new Set([
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
  OrderStatus.CANCELLED,
]);

export async function propagateOrderStatusToMarketplace(
  context: ActivityContext,
  input: PropagateOrderStatusActivityInput,
): Promise<PropagateOrderStatusResult> {
  if (input.origin && input.origin !== "OPENBASE") {
    return {
      propagated: false,
      reason: `Skipped outbound propagation for origin '${input.origin}'.`,
    };
  }

  if (!OUTBOUND_SYNC_STATUSES.has(input.newStatus)) {
    return {
      propagated: false,
      reason: `Status '${input.newStatus}' does not require outbound marketplace propagation.`,
    };
  }

  const { db, vault, registry } = context;
  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Context services (db, vault) unavailable in propagateOrderStatusToMarketplace.",
      "ContextUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(
      and(eq(orders.id, input.orderId), eq(orders.accountId, input.accountId)),
    )
    .limit(1);

  if (!order) {
    return {
      propagated: false,
      reason: `Order '${input.orderId}' not found.`,
    };
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, order.accountId),
      ),
    )
    .limit(1);

  if (
    !integration ||
    integration.type !== "MARKETPLACE" ||
    integration.status !== "ACTIVE"
  ) {
    return {
      propagated: false,
      reason: "Order integration is not an active marketplace integration.",
    };
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    return {
      propagated: false,
      reason: `No marketplace adapter registered for '${integration.provider}'.`,
    };
  }

  const decrypted = vault.decrypt(integration.encryptedCredentials);
  decrypted.accountId = integration.accountId;
  decrypted.integrationId = integration.id;

  await adapter.updateOrderStatus(
    decrypted,
    order.externalOrderId,
    input.newStatus,
  );

  return {
    propagated: true,
    reason: `Updated ${integration.provider} order '${order.externalOrderId}' to '${input.newStatus}'.`,
  };
}

export async function propagateOrderStatusToMarketplaceActivity(
  input: PropagateOrderStatusActivityInput,
): Promise<PropagateOrderStatusResult> {
  return propagateOrderStatusToMarketplace(getActivityContext(), input);
}
