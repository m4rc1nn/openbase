import { ApplicationFailure } from "@temporalio/activity";
import {
  AddressSchema,
  LabelFormat,
  OrderStatus,
  type Address,
  type CreateShipmentPayload,
} from "@openbase/contracts";
import {
  and,
  eq,
  orders,
  integrations,
  auditLogs,
  orderStatusHistory,
  shipments,
} from "@openbase/database";
import { createSchemaValidator, isRecord } from "@openbase/integrations-core";
import { buildShipmentLabelObjectKey } from "@openbase/storage";
import { getActivityContext, type ActivityContext } from "./context";
import { resolveIntegrationRuntimeCredentials } from "./credentials";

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
  courierIntegrationId?: string;
  courierProvider?: string;
}

export interface CourierShipmentResult {
  shipmentRecordId: string;
  shipmentId: string;
  trackingNumber: string;
  trackingUrl: string;
  carrier: string;
  labelObjectKey: string | null;
  labelFormat: LabelFormat | null;
  labelSizeBytes: number | null;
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
  courierIntegrationId?: string;
  courierProvider?: string;
}

export interface RecordCompensationFailureActivityInput {
  orderId: string;
  shipmentId: string;
  error: string;
  occurredAt: string;
}

const addressValidator = createSchemaValidator(AddressSchema);

const LABEL_FORMATS: ReadonlySet<unknown> = new Set(Object.values(LabelFormat));

function isLabelFormat(value: unknown): value is LabelFormat {
  return LABEL_FORMATS.has(value);
}

function resolveLabelContentType(format: LabelFormat): string {
  switch (format) {
    case LabelFormat.PDF:
      return "application/pdf";
    case LabelFormat.ZPL:
      return "application/zpl";
    case LabelFormat.EPL:
      return "application/epl";
  }
}

const FALLBACK_SENDER_ADDRESS: Address = {
  name: "OpenBase Warehouse",
  company: "OpenBase Warehouse",
  street: "Magazynowa",
  buildingNumber: "10",
  postalCode: "00-001",
  city: "Warszawa",
  countryCode: "PL",
  phoneNumber: "+48123456789",
  email: "warehouse@openbase.local",
};

export function resolveSenderAddress(
  config: Record<string, unknown>,
  isProduction: boolean = process.env.NODE_ENV === "production",
): Address {
  if (addressValidator.check(config.senderAddress)) {
    return config.senderAddress;
  }
  if (config.sandbox === true || !isProduction) {
    return FALLBACK_SENDER_ADDRESS;
  }
  throw ApplicationFailure.nonRetryable(
    "Courier integration is missing a valid config.senderAddress for production shipments.",
    "MissingSenderAddressError",
  );
}

export async function createCourierShipment(
  context: ActivityContext,
  input: CreateCourierShipmentActivityInput,
): Promise<CourierShipmentResult> {
  const { db, vault, registry, storage } = context;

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

  const [existingShipment] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.idempotencyKey, input.idempotencyKey),
      ),
    );

  if (existingShipment) {
    return {
      shipmentRecordId: existingShipment.id,
      shipmentId: existingShipment.externalShipmentId,
      trackingNumber: existingShipment.trackingNumber,
      trackingUrl: existingShipment.trackingUrl ?? "",
      carrier: existingShipment.carrier,
      labelObjectKey: existingShipment.labelObjectKey,
      labelFormat: isLabelFormat(existingShipment.labelFormat)
        ? existingShipment.labelFormat
        : null,
      labelSizeBytes: existingShipment.labelSizeBytes,
    };
  }

  const fallbackProvider = (input.courierProvider || "INPOST").toUpperCase();
  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(
      input.courierIntegrationId
        ? and(
            eq(integrations.id, input.courierIntegrationId),
            eq(integrations.accountId, order.accountId),
            eq(integrations.type, "COURIER"),
            eq(integrations.status, "ACTIVE"),
          )
        : and(
            eq(integrations.accountId, order.accountId),
            eq(integrations.provider, fallbackProvider),
            eq(integrations.status, "ACTIVE"),
          ),
    );

  if (!courierIntegration) {
    throw ApplicationFailure.nonRetryable(
      input.courierIntegrationId
        ? `Active courier integration '${input.courierIntegrationId}' was not found for account '${order.accountId}'.`
        : `Active courier integration for provider '${fallbackProvider}' was not found for account '${order.accountId}'.`,
      "CourierNotFoundError",
    );
  }

  const provider = (
    courierIntegration.provider || fallbackProvider
  ).toUpperCase();
  const decrypted = resolveIntegrationRuntimeCredentials(vault, {
    ...courierIntegration,
    provider,
  });

  const adapter = registry.getCourier(provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Courier adapter '${provider}' is not registered.`,
      "UnsupportedCourierError",
    );
  }

  const courierConfig = isRecord(courierIntegration.config)
    ? courierIntegration.config
    : {};
  const senderAddress = resolveSenderAddress(courierConfig);

  const payload: CreateShipmentPayload = {
    orderId: order.id,
    idempotencyKey: input.idempotencyKey,
    reference: input.idempotencyKey,
    sender: senderAddress,
    receiver: {
      ...order.deliveryAddress,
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

  let labelObjectKey: string | null = null;
  let labelFormat: LabelFormat | null = null;
  let labelSizeBytes: number | null = null;

  if (created.labelBufferBase64 && created.labelBufferBase64.length > 0) {
    const labelBuffer = Buffer.from(created.labelBufferBase64, "base64");
    const objectKey = buildShipmentLabelObjectKey({
      accountId: order.accountId,
      orderId: order.id,
      shipmentId: created.shipmentId,
      labelFormat: created.labelFormat,
    });
    const stored = await storage.putObject({
      key: objectKey,
      body: labelBuffer,
      contentType: resolveLabelContentType(created.labelFormat),
      metadata: {
        accountId: order.accountId,
        orderId: order.id,
        shipmentId: created.shipmentId,
      },
    });
    labelObjectKey = stored.key;
    labelFormat = created.labelFormat;
    labelSizeBytes = stored.sizeBytes;
  }

  let insertedShipmentId: string;
  try {
    const [inserted] = await db
      .insert(shipments)
      .values({
        accountId: order.accountId,
        orderId: order.id,
        integrationId: courierIntegration.id,
        idempotencyKey: input.idempotencyKey,
        carrier: provider,
        externalShipmentId: created.shipmentId,
        trackingNumber: created.trackingNumber,
        trackingUrl: created.trackingUrl ?? null,
        status: "CREATED",
        labelObjectKey,
        labelFormat,
        labelSizeBytes,
      })
      .returning({ id: shipments.id });

    insertedShipmentId = inserted?.id ?? created.shipmentId;
  } catch (err: unknown) {
    if (labelObjectKey) {
      await storage.deleteObject(labelObjectKey).catch(() => undefined);
    }
    throw err;
  }

  return {
    shipmentRecordId: insertedShipmentId,
    shipmentId: created.shipmentId,
    trackingNumber: created.trackingNumber,
    trackingUrl: created.trackingUrl ?? "",
    carrier: provider,
    labelObjectKey,
    labelFormat,
    labelSizeBytes,
  };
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
        labelObjectKey: input.shipment.labelObjectKey,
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

  const decrypted = resolveIntegrationRuntimeCredentials(vault, integration);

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
    input.trackingNumber,
    input.carrier,
  );

  await db.transaction(async (tx) => {
    await tx
      .update(orders)
      .set({
        status: "DISPATCHED",
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await tx.insert(orderStatusHistory).values({
      orderId: order.id,
      accountId: order.accountId,
      previousStatus: order.status,
      newStatus: "DISPATCHED",
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
      reason: `Marketplace notified with tracking ${input.trackingNumber}`,
    });
  });
}

export async function cancelCourierShipment(
  context: ActivityContext,
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in cancelCourierShipment.",
      "ContextUnavailableError",
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    return;
  }

  const fallbackProvider = (input.courierProvider || "INPOST").toUpperCase();
  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(
      input.courierIntegrationId
        ? and(
            eq(integrations.id, input.courierIntegrationId),
            eq(integrations.accountId, order.accountId),
            eq(integrations.type, "COURIER"),
          )
        : and(
            eq(integrations.accountId, order.accountId),
            eq(integrations.provider, fallbackProvider),
            eq(integrations.type, "COURIER"),
          ),
    );

  if (!courierIntegration) {
    return;
  }

  const provider = (
    courierIntegration.provider || fallbackProvider
  ).toUpperCase();
  const decrypted = resolveIntegrationRuntimeCredentials(vault, {
    ...courierIntegration,
    provider,
  });

  const adapter = registry.getCourier(provider);
  if (!adapter) {
    return;
  }

  try {
    await adapter.cancelShipment(decrypted, input.shipmentId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isAlreadyCancelled =
      message.includes("404") ||
      message.toLowerCase().includes("not found") ||
      message.toLowerCase().includes("already cancelled");

    if (!isAlreadyCancelled) {
      throw error;
    }
  }

  const now = new Date();
  await db
    .update(shipments)
    .set({
      status: "CANCELLED",
      cancelledAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.externalShipmentId, input.shipmentId),
      ),
    );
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
