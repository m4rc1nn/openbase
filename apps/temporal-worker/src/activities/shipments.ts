import { ApplicationFailure } from "@temporalio/activity";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  parseOrderMarketplaceConflict,
} from "@openbase/contracts";
import {
  and,
  eq,
  integrations,
  isNull,
  orders,
  shipments,
} from "@openbase/database";
import {
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  getCourierProviderDescriptor,
  isRecord,
} from "@openbase/integrations-core";
import { getActivityContext, type ActivityContext } from "./context";
import { cancelCourierShipment } from "./shipments/cancel";
import { createDirectCourierShipment } from "./shipments/direct-courier";
import {
  createBoundErliShipment,
  tryReuseExistingErliShipment,
} from "./shipments/erli-create";
import {
  mapExistingShipmentToResult,
  resolveSenderAddress,
} from "./shipments/helpers";
import {
  persistShipmentDetails,
  recordCompensationFailure,
  recordShipmentDispatchFailure,
  updateMarketplaceFulfillment,
} from "./shipments/persist";
import type {
  CancelCourierShipmentActivityInput,
  CourierShipmentResult,
  CreateCourierShipmentActivityInput,
  PersistShipmentDetailsActivityInput,
  RecordCompensationFailureActivityInput,
  RecordShipmentDispatchFailureActivityInput,
  UpdateMarketplaceFulfillmentActivityInput,
} from "./shipments/types";
import {
  createWzaShipment,
  tryReuseExistingAllegroShipment,
} from "./shipments/wza-create";

export * from "./shipments/types";
export {
  cancelCourierShipment,
  persistShipmentDetails,
  recordCompensationFailure,
  recordShipmentDispatchFailure,
  resolveSenderAddress,
  updateMarketplaceFulfillment,
};

export async function createCourierShipment(
  context: ActivityContext,
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  const { db, vault, registry } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Required context services (db, vault) unavailable in createCourierShipment.",
      "ContextUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    throw ApplicationFailure.nonRetryable(
      `Order '${input.orderId}' was not found.`,
      "OrderNotFoundError",
    );
  }

  const [existingByIdempotency] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.idempotencyKey, input.idempotencyKey),
      ),
    );

  let effectiveIdempotencyKey = input.idempotencyKey;
  let activeByIdempotency =
    existingByIdempotency && !existingByIdempotency.cancelledAt
      ? existingByIdempotency
      : undefined;

  if (existingByIdempotency?.cancelledAt) {
    effectiveIdempotencyKey = input.dispatchWorkflowId
      ? `${input.idempotencyKey}:${input.dispatchWorkflowId}`
      : `${input.idempotencyKey}:${Date.now()}`;

    const [retryByEffectiveKey] = await db
      .select()
      .from(shipments)
      .where(
        and(
          eq(shipments.accountId, order.accountId),
          eq(shipments.idempotencyKey, effectiveIdempotencyKey),
          isNull(shipments.cancelledAt),
        ),
      );
    activeByIdempotency = retryByEffectiveKey;
  }

  if (activeByIdempotency) {
    return mapExistingShipmentToResult(activeByIdempotency);
  }

  const [existingActiveForOrder] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.orderId, order.id),
        isNull(shipments.cancelledAt),
      ),
    );

  if (existingActiveForOrder) {
    return mapExistingShipmentToResult(existingActiveForOrder);
  }

  if (
    order.status === "CANCELLED" ||
    order.status === "RETURNED" ||
    order.status === "DISPATCHED"
  ) {
    throw ApplicationFailure.nonRetryable(
      `Cannot create shipment label for order '${order.id}' in status '${order.status}'.`,
      "InvalidOrderStatusError",
    );
  }

  if (parseOrderMarketplaceConflict(order.metadata)) {
    throw ApplicationFailure.nonRetryable(
      `Order '${order.id}' has an unresolved marketplace cancellation conflict.`,
      "MarketplaceConflictError",
    );
  }

  // Priority 1: Reuse existing Allegro shipment without creating a duplicate
  const [orderIntegration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, order.accountId),
      ),
    );

  const existingResult = await tryReuseExistingAllegroShipment({
    db,
    vault,
    registry,
    order,
    orderIntegration,
    input,
    effectiveIdempotencyKey,
  });
  if (existingResult) {
    return existingResult;
  }

  const existingErliResult = await tryReuseExistingErliShipment({
    db,
    vault,
    registry,
    order,
    orderIntegration,
    input,
    effectiveIdempotencyKey,
  });
  if (existingErliResult) {
    return existingErliResult;
  }

  // Priority 2: Dedicated ALLEGRO_WZA COURIER integration (using linked Marketplace OAuth2)
  const fallbackProvider = (input.courierProvider || "INPOST").toUpperCase();
  let prefetchedCourierIntegration:
    typeof integrations.$inferSelect | undefined;
  if (input.courierIntegrationId) {
    const [found] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.id, input.courierIntegrationId),
          eq(integrations.accountId, order.accountId),
        ),
      );
    if (!found) {
      throw ApplicationFailure.nonRetryable(
        `Courier integration '${input.courierIntegrationId}' was not found for account '${order.accountId}'.`,
        "CourierNotFoundError",
      );
    }
    const eligibility = evaluateCourierEligibilityForOrder({
      courier: found,
      orderIntegration,
      orderIntegrationId: order.integrationId,
    });
    if (!eligibility.eligible) {
      const errorType =
        eligibility.reason === "PARENT_MISMATCH" ||
        eligibility.reason === "PARENT_PROVIDER_MISMATCH"
          ? "CourierAccountMismatchError"
          : "CourierIneligibleError";
      throw ApplicationFailure.nonRetryable(
        formatCourierIneligibilityMessage(eligibility.reason),
        errorType,
      );
    }
    prefetchedCourierIntegration = found;
  }

  let wzaIntegration: typeof integrations.$inferSelect | undefined =
    prefetchedCourierIntegration?.provider.toUpperCase() ===
    CoreIntegrationProvider.ALLEGRO_WZA
      ? prefetchedCourierIntegration
      : undefined;

  const hasExplicitDirectCourier =
    Boolean(input.courierIntegrationId) ||
    (Boolean(input.courierProvider) &&
      input.courierProvider?.toUpperCase() !==
        CoreIntegrationProvider.ALLEGRO_WZA);
  const shouldUseImplicitWza =
    !wzaIntegration &&
    !hasExplicitDirectCourier &&
    (input.courierProvider?.toUpperCase() ===
      CoreIntegrationProvider.ALLEGRO_WZA ||
      orderIntegration?.provider.toUpperCase() === "ALLEGRO");

  if (shouldUseImplicitWza) {
    const [defaultWza] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.accountId, order.accountId),
          eq(integrations.type, IntegrationType.COURIER),
          eq(integrations.provider, CoreIntegrationProvider.ALLEGRO_WZA),
          eq(integrations.status, IntegrationStatus.ACTIVE),
          eq(integrations.parentIntegrationId, order.integrationId),
        ),
      );
    if (!defaultWza) {
      throw ApplicationFailure.nonRetryable(
        `No active ALLEGRO_WZA courier integration is linked to Allegro marketplace '${order.integrationId}' for account '${order.accountId}'. Select a courier explicitly or connect ALLEGRO_WZA.`,
        "CourierNotFoundError",
      );
    }
    wzaIntegration = defaultWza;
  }

  if (wzaIntegration) {
    return createWzaShipment({
      db,
      vault,
      registry,
      order,
      wzaIntegration,
      input,
      effectiveIdempotencyKey,
    });
  }

  let erliShippingIntegration: typeof integrations.$inferSelect | undefined =
    prefetchedCourierIntegration?.provider.toUpperCase() ===
    CoreIntegrationProvider.ERLI_SHIPPING
      ? prefetchedCourierIntegration
      : undefined;

  const hasExplicitOtherCourier =
    Boolean(input.courierIntegrationId) ||
    (Boolean(input.courierProvider) &&
      input.courierProvider?.toUpperCase() !==
        CoreIntegrationProvider.ERLI_SHIPPING);

  if (
    !erliShippingIntegration &&
    !hasExplicitOtherCourier &&
    (input.courierProvider?.toUpperCase() ===
      CoreIntegrationProvider.ERLI_SHIPPING ||
      orderIntegration?.provider.toUpperCase() === CoreIntegrationProvider.ERLI)
  ) {
    const orderDeliveryMethodId =
      isRecord(order.metadata) &&
      typeof order.metadata["deliveryMethodId"] === "string"
        ? order.metadata["deliveryMethodId"]
        : null;
    const descriptor = getCourierProviderDescriptor(
      CoreIntegrationProvider.ERLI_SHIPPING,
    );
    const shouldAutoSelectErli =
      input.courierProvider?.toUpperCase() ===
        CoreIntegrationProvider.ERLI_SHIPPING ||
      (descriptor.isDeliveryMethodSupported
        ? descriptor.isDeliveryMethodSupported(orderDeliveryMethodId)
        : false);

    if (shouldAutoSelectErli) {
      const [defaultErliShipping] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.accountId, order.accountId),
            eq(integrations.type, IntegrationType.COURIER),
            eq(integrations.provider, CoreIntegrationProvider.ERLI_SHIPPING),
            eq(integrations.status, IntegrationStatus.ACTIVE),
            eq(integrations.parentIntegrationId, order.integrationId),
          ),
        );
      if (defaultErliShipping) {
        erliShippingIntegration = defaultErliShipping;
      } else if (
        input.courierProvider?.toUpperCase() ===
        CoreIntegrationProvider.ERLI_SHIPPING
      ) {
        throw ApplicationFailure.nonRetryable(
          `No active ERLI_SHIPPING courier integration is linked to Erli marketplace '${order.integrationId}' for account '${order.accountId}'.`,
          "CourierNotFoundError",
        );
      }
    }
  }

  if (erliShippingIntegration) {
    return createBoundErliShipment({
      db,
      vault,
      registry,
      order,
      courierIntegration: erliShippingIntegration,
      input,
      effectiveIdempotencyKey,
    });
  }

  // Priority 3: Direct CourierAdapter fallback (e.g. InPost ShipX)
  return createDirectCourierShipment({
    db,
    vault,
    registry,
    order,
    prefetchedCourierIntegration,
    fallbackProvider,
    input,
    effectiveIdempotencyKey,
  });
}

export async function createCourierShipmentActivity(
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  return createCourierShipment(getActivityContext(), input);
}

export async function persistShipmentDetailsActivity(
  input: PersistShipmentDetailsActivityInput,
): Promise<void> {
  return persistShipmentDetails(getActivityContext(), input);
}

export async function updateMarketplaceFulfillmentActivity(
  input: UpdateMarketplaceFulfillmentActivityInput,
): Promise<void> {
  return updateMarketplaceFulfillment(getActivityContext(), input);
}

export async function cancelCourierShipmentActivity(
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  return cancelCourierShipment(getActivityContext(), input);
}

export async function recordCompensationFailureActivity(
  input: RecordCompensationFailureActivityInput,
): Promise<void> {
  return recordCompensationFailure(getActivityContext(), input);
}

export async function recordShipmentDispatchFailureActivity(
  input: RecordShipmentDispatchFailureActivityInput,
): Promise<void> {
  return recordShipmentDispatchFailure(getActivityContext(), input);
}
