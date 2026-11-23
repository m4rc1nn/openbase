import { ApplicationFailure } from "@temporalio/activity";
import {
  LabelFormat,
  OrderStatus,
  type Address,
  type CreateShipmentPayload,
  type EncryptedCredentialsDto,
} from "@openbase/contracts";
import { eq, orders, integrations, auditLogs } from "@openbase/database";
import { getActivityContext, type ActivityContext } from "./context.js";

export interface CourierDimensions {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightKg: number;
}

export interface CreateCourierShipmentActivityInput {
  orderId: string;
  packageIndex?: number;
  idempotencyKey: string;
  dimensions: CourierDimensions;
  courierProvider?: string;
}

export interface CourierShipmentResult {
  shipmentId: string;
  trackingNumber: string;
  trackingUrl: string;
  carrier: string;
  labelFormat: LabelFormat;
  labelBufferBase64: string;
}

export interface PersistShipmentDetailsActivityInput {
  orderId: string;
  shipment: CourierShipmentResult;
}

export interface UpdateMarketplaceFulfillmentActivityInput {
  orderId: string;
  trackingNumber: string;
  carrier: string;
}

export interface CancelCourierShipmentActivityInput {
  orderId: string;
  shipmentId: string;
  reason?: string;
  courierProvider?: string;
}

export interface RecordCompensationFailureActivityInput {
  orderId: string;
  shipmentId: string;
  error: string;
  occurredAt: string;
}

const DEFAULT_SENDER_ADDRESS: Address = {
  name: "OpenBase Warehouse",
  company: "OpenBase Sp. z o.o.",
  street: "Magazynowa",
  buildingNumber: "10",
  postalCode: "00-001",
  city: "Warszawa",
  countryCode: "PL",
  phoneNumber: "+48123456789",
  email: "magazyn@openbase.local",
};

export async function createCourierShipment(
  context: ActivityContext,
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Required context services (db, vault, registry) unavailable in createCourierShipment.",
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

  const existingMetadata = (order.metadata as Record<string, unknown>) || {};
  const existingShipments =
    (existingMetadata.shipments as Record<string, CourierShipmentResult>) || {};

  // Idempotency / reconciliation: return shipment if already generated for this key
  const existing = existingShipments[input.idempotencyKey];
  if (existing) {
    return existing;
  }

  const provider = (input.courierProvider || "INPOST").toUpperCase();
  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.provider, provider));

  if (!courierIntegration) {
    throw ApplicationFailure.nonRetryable(
      `Active courier integration for provider '${provider}' was not found.`,
      "CourierNotFoundError",
    );
  }

  const decrypted = vault.decrypt(
    courierIntegration.encryptedCredentials as EncryptedCredentialsDto,
  );
  const adapter = registry.getCourier(provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Courier adapter '${provider}' is not registered.`,
      "UnsupportedCourierError",
    );
  }

  const deliveryAddress = order.deliveryAddress as Address;
  const payload: CreateShipmentPayload = {
    orderId: order.id,
    idempotencyKey: input.idempotencyKey,
    reference: input.idempotencyKey,
    sender: DEFAULT_SENDER_ADDRESS,
    receiver: {
      ...deliveryAddress,
      pickupPointId: order.pickupPointId || undefined,
    },
    packages: [
      {
        weightKg: input.dimensions.weightKg,
        dimensions: {
          lengthCm: Math.max(1, Math.round(input.dimensions.lengthMm / 10)),
          widthCm: Math.max(1, Math.round(input.dimensions.widthMm / 10)),
          heightCm: Math.max(1, Math.round(input.dimensions.heightMm / 10)),
        },
      },
    ],
  };

  const created = await adapter.createShipment(decrypted, payload);

  const result: CourierShipmentResult = {
    shipmentId: created.shipmentId,
    trackingNumber: created.trackingNumber,
    trackingUrl:
      created.trackingUrl ||
      `https://inpost.pl/sledzenie-przesylek?number=${created.trackingNumber}`,
    carrier: provider,
    labelFormat: created.labelFormat,
    labelBufferBase64: created.labelBufferBase64,
  };

  // Immediately persist shipment to order metadata to prevent duplicate creations on retry
  const updatedShipments = {
    ...existingShipments,
    [input.idempotencyKey]: result,
  };

  await db
    .update(orders)
    .set({
      metadata: {
        ...existingMetadata,
        shipments: updatedShipments,
        activeShipment: result,
      },
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id));

  return result;
}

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
    await tx
      .update(orders)
      .set({
        status: "PACKED",
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      action: "SHIPMENT_CREATED",
      resource: "order",
      resourceId: order.id,
      changes: { shipment: input.shipment },
    });
  });
}

export async function updateMarketplaceFulfillment(
  context: ActivityContext,
  input: UpdateMarketplaceFulfillmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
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
    .where(eq(integrations.id, order.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace integration '${order.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  const decrypted = vault.decrypt(
    integration.encryptedCredentials as EncryptedCredentialsDto,
  );
  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  await adapter.updateOrderStatus(
    decrypted,
    order.externalOrderId,
    OrderStatus.DISPATCHED,
  );

  await db
    .update(orders)
    .set({
      status: "DISPATCHED",
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id));
}

export async function cancelCourierShipment(
  context: ActivityContext,
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in cancelCourierShipment.",
      "ContextUnavailableError",
    );
  }

  const provider = (input.courierProvider || "INPOST").toUpperCase();
  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.provider, provider));

  if (!courierIntegration) {
    // If integration does not exist, consider cancellation safe/noop
    return;
  }

  const decrypted = vault.decrypt(
    courierIntegration.encryptedCredentials as EncryptedCredentialsDto,
  );
  const adapter = registry.getCourier(provider);
  if (!adapter) {
    return;
  }

  try {
    await adapter.cancelShipment(decrypted, input.shipmentId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Idempotent cancellation: 404 or already cancelled is treated as success
    if (
      message.includes("404") ||
      message.toLowerCase().includes("not found") ||
      message.toLowerCase().includes("already cancelled")
    ) {
      // Idempotently ignored
    } else {
      throw error;
    }
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (order) {
    const metadata = (order.metadata as Record<string, unknown>) || {};
    await db
      .update(orders)
      .set({
        metadata: {
          ...metadata,
          cancelledShipmentId: input.shipmentId,
          shipmentCancelledAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
  }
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

  const metadata = (order.metadata as Record<string, unknown>) || {};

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

export async function createCourierShipmentActivity(
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  const context = getActivityContext();
  return createCourierShipment(context, input);
}

export async function persistShipmentDetailsActivity(
  input: PersistShipmentDetailsActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return persistShipmentDetails(context, input);
}

export async function updateMarketplaceFulfillmentActivity(
  input: UpdateMarketplaceFulfillmentActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return updateMarketplaceFulfillment(context, input);
}

export async function cancelCourierShipmentActivity(
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return cancelCourierShipment(context, input);
}

export async function recordCompensationFailureActivity(
  input: RecordCompensationFailureActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return recordCompensationFailure(context, input);
}
