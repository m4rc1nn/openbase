import { createHash } from "node:crypto";
import { createHash } from "node:crypto";
import { ApplicationFailure } from "@temporalio/activity";
import {
  AddressSchema,
  LabelFormat,
  OrderStatus,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type Address,
  type CreateShipmentPayload,
} from "@openbase/contracts";
import {
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  isAllegroWzaShipmentUuid,
} from "@openbase/integration-allegro";
import {
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  isAllegroWzaShipmentUuid,
} from "@openbase/integration-allegro";
import {
  and,
  eq,
  fulfillOrderInventoryInTx,
  isNull,
  fulfillOrderInventoryInTx,
  isNull,
  orders,
  integrations,
  auditLogs,
  orderStatusHistory,
  outboxEvents,
  outboxEvents,
  shipments,
} from "@openbase/database";
import { createSchemaValidator, isRecord } from "@openbase/integrations-core";
import { buildShipmentLabelObjectKey } from "@openbase/storage";
import { getActivityContext, type ActivityContext } from "./context";
import {
  resolveIntegrationRuntimeCredentials,
  withFreshIntegrationCredentials,
} from "./credentials";
import {
  resolveIntegrationRuntimeCredentials,
  withFreshIntegrationCredentials,
} from "./credentials";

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
  codAmount?: number;
  codCurrency?: string;
}

export interface ConfirmOrderDispatchedActivityInput {
  orderId: string;
  reason?: string;
  actorId?: string;
  actorType?: string;
}

export interface ConfirmOrderDispatchedResult {
  orderId: string;
  transitioned: boolean;
  fulfilledCount: number;
  codAmount?: number;
  codCurrency?: string;
}

export interface ConfirmOrderDispatchedActivityInput {
  orderId: string;
  reason?: string;
  actorId?: string;
  actorType?: string;
}

export interface ConfirmOrderDispatchedResult {
  orderId: string;
  transitioned: boolean;
  fulfilledCount: number;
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

function toDeterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function formatStreetWithNumber(address: Address): string {
  return address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
}

function toDeterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function formatStreetWithNumber(address: Address): string {
  return address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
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

  const [existingByIdempotency] = await db
  const [existingByIdempotency] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.idempotencyKey, input.idempotencyKey),
      ),
    );

  if (existingByIdempotency) {
    return {
      shipmentRecordId: existingByIdempotency.id,
      shipmentId: existingByIdempotency.externalShipmentId,
      trackingNumber: existingByIdempotency.trackingNumber,
      trackingUrl: existingByIdempotency.trackingUrl ?? "",
      carrier: existingByIdempotency.carrier,
      labelObjectKey: existingByIdempotency.labelObjectKey,
      labelFormat: isLabelFormat(existingByIdempotency.labelFormat)
        ? existingByIdempotency.labelFormat
        : null,
      labelSizeBytes: existingByIdempotency.labelSizeBytes,
    };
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
    return {
      shipmentRecordId: existingActiveForOrder.id,
      shipmentId: existingActiveForOrder.externalShipmentId,
      trackingNumber: existingActiveForOrder.trackingNumber,
      trackingUrl: existingActiveForOrder.trackingUrl ?? "",
      carrier: existingActiveForOrder.carrier,
      labelObjectKey: existingActiveForOrder.labelObjectKey,
      labelFormat: isLabelFormat(existingActiveForOrder.labelFormat)
        ? existingActiveForOrder.labelFormat
        : null,
      labelSizeBytes: existingActiveForOrder.labelSizeBytes,
    };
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

  // Priority 1 & 2: Allegro existing shipments + Wysylam z Allegro (WzA)
  const [orderIntegration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, order.accountId),
        eq(integrations.status, "ACTIVE"),
      ),
    );

  if (
    orderIntegration &&
    orderIntegration.provider.toUpperCase() === "ALLEGRO"
  ) {
    const allegroAdapter = new AllegroMarketplaceAdapter();
    try {
      const allegroResult = await withFreshIntegrationCredentials(
        db,
        vault,
        orderIntegration,
        async (freshAllegroCreds): Promise<CourierShipmentResult | null> => {
          // Priority 1: Reuse existing Allegro shipment without creating a duplicate
          const existingAllegroShipments =
            await allegroAdapter.getExistingOrderShipments(
              freshAllegroCreds,
              order.externalOrderId,
            );
          const firstExisting = existingAllegroShipments.find(
            (s) => s.waybill.trim().length > 0,
          );

          if (firstExisting) {
            const externalShipmentId =
              firstExisting.id?.trim() || firstExisting.waybill.trim();
            let labelObjectKey: string | null = null;
            let labelFormat: LabelFormat | null = null;
            let labelSizeBytes: number | null = null;

            if (isAllegroWzaShipmentUuid(externalShipmentId) && storage) {
              try {
                const pdfBuffer = await allegroAdapter.downloadWzaLabelA6Pdf(
                  freshAllegroCreds,
                  [externalShipmentId],
                );
                const objectKey = buildShipmentLabelObjectKey({
                  accountId: order.accountId,
                  orderId: order.id,
                  shipmentId: externalShipmentId,
                  labelFormat: LabelFormat.PDF,
                });
                const stored = await storage.putObject({
                  key: objectKey,
                  body: pdfBuffer,
                  contentType: resolveLabelContentType(LabelFormat.PDF),
                  metadata: {
                    accountId: order.accountId,
                    orderId: order.id,
                    shipmentId: externalShipmentId,
                  },
                });
                labelObjectKey = stored.key;
                labelFormat = LabelFormat.PDF;
                labelSizeBytes = stored.sizeBytes;
              } catch {
                // Tracking sync still succeeds even if existing shipment PDF cannot be fetched via WzA.
              }
            }

            const carrier =
              firstExisting.carrierName?.trim() ||
              firstExisting.carrierId?.trim() ||
              "ALLEGRO";
            const [inserted] = await db
              .insert(shipments)
              .values({
                accountId: order.accountId,
                orderId: order.id,
                integrationId: orderIntegration.id,
                idempotencyKey: input.idempotencyKey,
                carrier,
                externalShipmentId,
                trackingNumber: firstExisting.waybill,
                trackingUrl: null,
                status: "CREATED",
                labelObjectKey,
                labelFormat,
                labelSizeBytes,
                metadata: { source: "ALLEGRO_EXISTING" },
              })
              .returning({ id: shipments.id });

            return {
              shipmentRecordId: inserted?.id ?? externalShipmentId,
              shipmentId: externalShipmentId,
              trackingNumber: firstExisting.waybill,
              trackingUrl: "",
              carrier,
              labelObjectKey,
              labelFormat,
              labelSizeBytes,
            };
          }

          // Priority 2: Create shipment via Allegro Shipment Management API (WzA)
          const allegroDeliveryMethodId =
            typeof order.metadata["allegroDeliveryMethodId"] === "string"
              ? order.metadata["allegroDeliveryMethodId"].trim()
              : "";

          if (allegroDeliveryMethodId.length > 0) {
            const services =
              await allegroAdapter.listDeliveryServices(freshAllegroCreds);
            const allegroConfig = isRecord(orderIntegration.config)
              ? orderIntegration.config
              : {};
            const configuredCredsId =
              typeof allegroConfig["wzaCredentialsId"] === "string"
                ? allegroConfig["wzaCredentialsId"].trim()
                : undefined;
            const matchedService =
              services.find(
                (svc) =>
                  svc.id.deliveryMethodId === allegroDeliveryMethodId &&
                  (configuredCredsId
                    ? svc.id.credentialsId === configuredCredsId
                    : !svc.id.credentialsId),
              ) ??
              services.find(
                (svc) => svc.id.deliveryMethodId === allegroDeliveryMethodId,
              );

            if (matchedService) {
              const codResolution = resolveCodAmountDue(order);
              if (codResolution.status === "BLOCKED") {
                throw ApplicationFailure.nonRetryable(
                  codResolution.reason,
                  "InvalidCodAmountError",
                );
              }

              const senderAddress = resolveSenderAddress(allegroConfig);
              const codIban =
                typeof allegroConfig["codIban"] === "string"
                  ? allegroConfig["codIban"].trim()
                  : undefined;

              const wzaResult = await allegroAdapter.createWzaShipmentAndLabel(
                freshAllegroCreds,
                {
                  commandId: toDeterministicUuid(input.idempotencyKey),
                  deliveryMethodId: matchedService.id.deliveryMethodId,
                  credentialsId: matchedService.id.credentialsId ?? null,
                  sender: {
                    name: senderAddress.name,
                    ...(senderAddress.company
                      ? { company: senderAddress.company }
                      : {}),
                    street: formatStreetWithNumber(senderAddress),
                    postalCode: senderAddress.postalCode,
                    city: senderAddress.city,
                    countryCode: senderAddress.countryCode,
                    email: senderAddress.email ?? "warehouse@openbase.local",
                    phone: senderAddress.phoneNumber ?? "+48123456789",
                  },
                  receiver: {
                    name: order.deliveryAddress.name,
                    ...(order.deliveryAddress.company
                      ? { company: order.deliveryAddress.company }
                      : {}),
                    street: formatStreetWithNumber(order.deliveryAddress),
                    postalCode: order.deliveryAddress.postalCode,
                    city: order.deliveryAddress.city,
                    countryCode: order.deliveryAddress.countryCode,
                    email:
                      order.deliveryAddress.email ??
                      order.customerEmail ??
                      "buyer@allegro.pl",
                    phone:
                      order.deliveryAddress.phoneNumber ??
                      order.customerPhone ??
                      "+48123456789",
                    ...(order.pickupPointId
                      ? { point: order.pickupPointId }
                      : {}),
                  },
                  referenceNumber: order.externalOrderId,
                  packages: [
                    {
                      type: "PACKAGE",
                      weight: {
                        value: input.dimensions.weightKg.toFixed(2),
                        unit: "KILOGRAMS",
                      },
                      length: {
                        value: String(
                          Math.max(
                            1,
                            Math.round(input.dimensions.lengthMm / 10),
                          ),
                        ),
                        unit: "CENTIMETER",
                      },
                      width: {
                        value: String(
                          Math.max(
                            1,
                            Math.round(input.dimensions.widthMm / 10),
                          ),
                        ),
                        unit: "CENTIMETER",
                      },
                      height: {
                        value: String(
                          Math.max(
                            1,
                            Math.round(input.dimensions.heightMm / 10),
                          ),
                        ),
                        unit: "CENTIMETER",
                      },
                    },
                  ],
                  ...(codResolution.status === "RESOLVED"
                    ? {
                      cashOnDelivery: {
                        amount: codResolution.amount.toFixed(2),
                        currency: codResolution.currency,
                        ...(codIban ? { iban: codIban } : {}),
                      },
                      insurance: {
                        amount: codResolution.amount.toFixed(2),
                        currency: codResolution.currency,
                      },
                    }
                    : {}),
                  labelFormat: "PDF",
                },
              );

              const objectKey = buildShipmentLabelObjectKey({
                accountId: order.accountId,
                orderId: order.id,
                shipmentId: wzaResult.shipmentId,
                labelFormat: LabelFormat.PDF,
              });
              const stored = await storage.putObject({
                key: objectKey,
                body: wzaResult.labelPdf,
                contentType: resolveLabelContentType(LabelFormat.PDF),
                metadata: {
                  accountId: order.accountId,
                  orderId: order.id,
                  shipmentId: wzaResult.shipmentId,
                },
              });

              try {
                const [inserted] = await db
                  .insert(shipments)
                  .values({
                    accountId: order.accountId,
                    orderId: order.id,
                    integrationId: orderIntegration.id,
                    idempotencyKey: input.idempotencyKey,
                    carrier: wzaResult.carrier,
                    externalShipmentId: wzaResult.shipmentId,
                    trackingNumber: wzaResult.waybill,
                    trackingUrl: null,
                    status: "CREATED",
                    labelObjectKey: stored.key,
                    labelFormat: LabelFormat.PDF,
                    labelSizeBytes: stored.sizeBytes,
                    metadata: { source: "ALLEGRO_WZA" },
                  })
                  .returning({ id: shipments.id });

                return {
                  shipmentRecordId: inserted?.id ?? wzaResult.shipmentId,
                  shipmentId: wzaResult.shipmentId,
                  trackingNumber: wzaResult.waybill,
                  trackingUrl: "",
                  carrier: wzaResult.carrier,
                  labelObjectKey: stored.key,
                  labelFormat: LabelFormat.PDF,
                  labelSizeBytes: stored.sizeBytes,
                };
              } catch (err: unknown) {
                await storage.deleteObject(stored.key).catch(() => undefined);
                throw err;
              }
            } else if (!input.courierIntegrationId) {
              throw ApplicationFailure.nonRetryable(
                `Delivery method '${allegroDeliveryMethodId}' is not available in Wysylam z Allegro. Select a direct courier connector as fallback.`,
                "UnsupportedDeliveryMethodError",
              );
            }
          } else if (!input.courierIntegrationId) {
            throw ApplicationFailure.nonRetryable(
              "Order is missing Allegro deliveryMethodId for Wysylam z Allegro. Select a direct courier connector as fallback.",
              "UnsupportedDeliveryMethodError",
            );
          }
          return null;
        },
      );
      if (allegroResult) {
        return allegroResult;
      }
    } catch (err: unknown) {
      const isAllegroAuthError =
        err instanceof AllegroAuthorizationError ||
        (err instanceof ApplicationFailure &&
          err.type === "AllegroAuthorizationError");
      if (isAllegroAuthError) {
        if (!input.courierIntegrationId) {
          throw ApplicationFailure.nonRetryable(
            "Allegro integration lacks 'allegro:api:shipments:read' / 'allegro:api:shipments:write' OAuth scopes. Re-authorize Allegro or select a direct courier connector.",
            "AllegroShipmentScopeError",
          );
        }
      } else if (err instanceof ApplicationFailure) {
        throw err;
      } else if (!input.courierIntegrationId) {
        throw err;
      }
    } finally {
      allegroAdapter.destroy();
    }
  }

  // Priority 3: Direct CourierAdapter fallback (e.g. InPost ShipX)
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

  const codResolution = resolveCodAmountDue(order, {
    supportedCurrencies: provider === "INPOST" ? ["PLN"] : undefined,
  });
  if (codResolution.status === "BLOCKED") {
    throw ApplicationFailure.nonRetryable(
      codResolution.reason,
      "InvalidCodAmountError",
    );
  }

  const codResolution = resolveCodAmountDue(order, {
    supportedCurrencies: provider === "INPOST" ? ["PLN"] : undefined,
  });
  if (codResolution.status === "BLOCKED") {
    throw ApplicationFailure.nonRetryable(
      codResolution.reason,
      "InvalidCodAmountError",
    );
  }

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
    ...(codResolution.status === "RESOLVED"
      ? {
        codAmount: codResolution.amount,
        codCurrency: codResolution.currency,
      }
      : {}),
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

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  await withFreshIntegrationCredentials(db, vault, integration, (decrypted) =>
    adapter.updateOrderStatus(
      decrypted,
      order.externalOrderId,
      OrderStatus.PACKED,
      input.trackingNumber,
      input.carrier,
    ),
    await withFreshIntegrationCredentials(db, vault, integration, (decrypted) =>
      adapter.updateOrderStatus(
        decrypted,
        order.externalOrderId,
        OrderStatus.PACKED,
        input.trackingNumber,
        input.carrier,
      ),
    );

  // Label creation + attaching tracking number leaves the order in PACKED state
  // (READY_FOR_SHIPMENT on Allegro). Transition to DISPATCHED and inventory
  // fulfillment happen strictly when the parcel is actually handed to the carrier.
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

/**
 * Atomically and idempotently transitions an order to DISPATCHED upon actual
 * carrier handover, executing `fulfillOrderInventoryInTx` exactly once inside
 * the same PostgreSQL transaction (safe against Temporal retries and races).
 */
export async function confirmOrderDispatched(
  context: ActivityContext,
  input: ConfirmOrderDispatchedActivityInput,
): Promise<ConfirmOrderDispatchedResult> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in confirmOrderDispatched.",
      "DatabaseUnavailableError",
    );
  }

  const actorId = input.actorId ?? "temporal-worker";
  const actorType = input.actorType ?? "WORKFLOW";

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .for("update")
      .limit(1);

    if (!order) {
      throw ApplicationFailure.nonRetryable(
        `Order '${input.orderId}' not found.`,
        "OrderNotFoundError",
      );
    }

    if (order.status === "CANCELLED" || order.status === "RETURNED") {
      throw ApplicationFailure.nonRetryable(
        `Cannot dispatch order '${order.id}' in terminal status '${order.status}'.`,
        "InvalidOrderStatusError",
      );
    }

    const { fulfilledCount } = await fulfillOrderInventoryInTx(tx, {
      accountId: order.accountId,
      orderId: order.id,
      actorId,
      actorType,
    });

    if (order.status === "DISPATCHED") {
      return {
        orderId: order.id,
        transitioned: false,
        fulfilledCount,
      };
    }

    const now = new Date();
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

/**
 * Atomically and idempotently transitions an order to DISPATCHED upon actual
 * carrier handover, executing `fulfillOrderInventoryInTx` exactly once inside
 * the same PostgreSQL transaction (safe against Temporal retries and races).
 */
export async function confirmOrderDispatched(
  context: ActivityContext,
  input: ConfirmOrderDispatchedActivityInput,
): Promise<ConfirmOrderDispatchedResult> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in confirmOrderDispatched.",
      "DatabaseUnavailableError",
    );
  }

  const actorId = input.actorId ?? "temporal-worker";
  const actorType = input.actorType ?? "WORKFLOW";

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .for("update")
      .limit(1);

    if (!order) {
      throw ApplicationFailure.nonRetryable(
        `Order '${input.orderId}' not found.`,
        "OrderNotFoundError",
      );
    }

    if (order.status === "CANCELLED" || order.status === "RETURNED") {
      throw ApplicationFailure.nonRetryable(
        `Cannot dispatch order '${order.id}' in terminal status '${order.status}'.`,
        "InvalidOrderStatusError",
      );
    }

    const { fulfilledCount } = await fulfillOrderInventoryInTx(tx, {
      accountId: order.accountId,
      orderId: order.id,
      actorId,
      actorType,
    });

    if (order.status === "DISPATCHED") {
      return {
        orderId: order.id,
        transitioned: false,
        fulfilledCount,
      };
    }

    const now = new Date();
    await tx
      .update(orders)
      .set({
        status: "DISPATCHED",
        updatedAt: now,
        updatedAt: now,
      })
      .where(eq(orders.id, order.id));

    await tx.insert(orderStatusHistory).values({
      orderId: order.id,
      accountId: order.accountId,
      previousStatus: order.status,
      newStatus: "DISPATCHED",
      actorId,
      actorType,
      reason: input.reason ?? "Parcel handed over to carrier",
    });

    await tx.insert(auditLogs).values({
      accountId: order.accountId,
      actorId,
      actorType: actorType === "USER" ? "USER" : "WORKFLOW",
      action: "ORDER_DISPATCHED",
      resource: "order",
      resourceId: order.id,
      changes: {
        previousStatus: order.status,
        newStatus: "DISPATCHED",
        fulfilledCount,
        reason: input.reason ?? null,
      },
    });

    await tx.insert(outboxEvents).values({
      accountId: order.accountId,
      eventType: "orderStatusChanged",
      aggregateType: "order",
      aggregateId: order.id,
      deduplicationKey: `order-status:${order.id}:${order.status}:DISPATCHED`,
      payload: {
        orderId: order.id,
        accountId: order.accountId,
        previousStatus: order.status,
        newStatus: "DISPATCHED",
        origin: "OPENBASE",
      },
    });

    return {
      orderId: order.id,
      transitioned: true,
      fulfilledCount,
    };
    actorId,
      actorType,
      reason: input.reason ?? "Parcel handed over to carrier",
    });

  await tx.insert(auditLogs).values({
    accountId: order.accountId,
    actorId,
    actorType: actorType === "USER" ? "USER" : "WORKFLOW",
    action: "ORDER_DISPATCHED",
    resource: "order",
    resourceId: order.id,
    changes: {
      previousStatus: order.status,
      newStatus: "DISPATCHED",
      fulfilledCount,
      reason: input.reason ?? null,
    },
  });

  await tx.insert(outboxEvents).values({
    accountId: order.accountId,
    eventType: "orderStatusChanged",
    aggregateType: "order",
    aggregateId: order.id,
    deduplicationKey: `order-status:${order.id}:${order.status}:DISPATCHED`,
    payload: {
      orderId: order.id,
      accountId: order.accountId,
      previousStatus: order.status,
      newStatus: "DISPATCHED",
      origin: "OPENBASE",
    },
  });

  return {
    orderId: order.id,
    transitioned: true,
    fulfilledCount,
  };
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

export async function confirmOrderDispatchedActivity(
  input: ConfirmOrderDispatchedActivityInput,
): Promise<ConfirmOrderDispatchedResult> {
  const context = getActivityContext();
  return confirmOrderDispatched(context, input);
}

export async function confirmOrderDispatchedActivity(
  input: ConfirmOrderDispatchedActivityInput,
): Promise<ConfirmOrderDispatchedResult> {
  const context = getActivityContext();
  return confirmOrderDispatched(context, input);
}
