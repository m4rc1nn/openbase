import { ApplicationFailure } from "@temporalio/activity";
import {
  PaymentStatus,
  resolveCodAmountDue,
  type CreateShipmentPayload,
  type LabelFormat,
} from "@openbase/contracts";
import {
  and,
  eq,
  integrations,
  shipments,
  type orders,
} from "@openbase/database";
import {
  getCourierProviderDescriptor,
  isRecord,
} from "@openbase/integrations-core";
import type { ActivityContext } from "../context";
import { resolveIntegrationRuntimeCredentials } from "../credentials";
import { resolveSenderAddress } from "./helpers";
import type {
  CourierShipmentResult,
  CreateCourierShipmentActivityInput,
} from "./types";

export async function createDirectCourierShipment(params: {
  db: NonNullable<ActivityContext["db"]>;
  vault: NonNullable<ActivityContext["vault"]>;
  registry: ActivityContext["registry"];
  order: typeof orders.$inferSelect;
  prefetchedCourierIntegration: typeof integrations.$inferSelect | undefined;
  fallbackProvider: string;
  input: CreateCourierShipmentActivityInput;
  effectiveIdempotencyKey: string;
}): Promise<CourierShipmentResult> {
  const {
    db,
    vault,
    registry,
    order,
    prefetchedCourierIntegration,
    fallbackProvider,
    input,
    effectiveIdempotencyKey,
  } = params;

  const courierIntegration =
    prefetchedCourierIntegration ??
    (input.courierIntegrationId
      ? undefined
      : (
          await db
            .select()
            .from(integrations)
            .where(
              and(
                eq(integrations.accountId, order.accountId),
                eq(integrations.provider, fallbackProvider),
                eq(integrations.status, "ACTIVE"),
              ),
            )
        )[0]);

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

  const PAYMENT_STATUS_MAP: Readonly<
    Record<(typeof order)["paymentStatus"], PaymentStatus>
  > = {
    UNPAID: PaymentStatus.UNPAID,
    PAID: PaymentStatus.PAID,
    CASH_ON_DELIVERY: PaymentStatus.CASH_ON_DELIVERY,
    REFUNDED: PaymentStatus.REFUNDED,
    PARTIALLY_REFUNDED: PaymentStatus.PARTIALLY_REFUNDED,
  };
  const codResolution = resolveCodAmountDue(
    {
      paymentStatus: PAYMENT_STATUS_MAP[order.paymentStatus],
      totalGross: order.totalGross,
      currency: order.currency,
      metadata: order.metadata,
    },
    {
      supportedCurrencies:
        getCourierProviderDescriptor(provider).supportedCodCurrencies,
    },
  );
  if (codResolution.status === "BLOCKED") {
    throw ApplicationFailure.nonRetryable(
      codResolution.reason,
      "InvalidCodAmountError",
    );
  }

  const payload: CreateShipmentPayload = {
    orderId: order.id,
    idempotencyKey: effectiveIdempotencyKey,
    reference: effectiveIdempotencyKey,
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

  const labelFormat: LabelFormat | null = created.labelFormat ?? null;
  const [inserted] = await db
    .insert(shipments)
    .values({
      accountId: order.accountId,
      orderId: order.id,
      integrationId: courierIntegration.id,
      idempotencyKey: effectiveIdempotencyKey,
      carrier: provider,
      externalShipmentId: created.shipmentId,
      trackingNumber: created.trackingNumber,
      trackingUrl: created.trackingUrl ?? null,
      status: "CREATED",
      labelFormat,
    })
    .returning({ id: shipments.id });

  const insertedShipmentId = inserted?.id ?? created.shipmentId;

  return {
    shipmentRecordId: insertedShipmentId,
    shipmentId: created.shipmentId,
    trackingNumber: created.trackingNumber,
    trackingUrl: created.trackingUrl ?? "",
    carrier: provider,
    labelFormat,
    source: "DIRECT_COURIER",
    createdByOperation: true,
    createdShipmentIds: [created.shipmentId],
  };
}
