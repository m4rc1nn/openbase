import { ApplicationFailure } from "@temporalio/activity";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  LabelFormat,
} from "@openbase/contracts";
import {
  and,
  eq,
  integrations,
  shipments,
  type orders,
} from "@openbase/database";
import {
  IntegrationAuthorizationError,
  IntegrationError,
  isRecord,
  resolveEffectiveParentIntegrationId,
} from "@openbase/integrations-core";
import type { ActivityContext } from "../context";
import { withFreshIntegrationCredentials } from "../credentials";
import type {
  CourierShipmentResult,
  CreateCourierShipmentActivityInput,
} from "./types";

type OrderRow = typeof orders.$inferSelect;
type IntegrationRow = typeof integrations.$inferSelect;

function readOrderDeliveryMethodId(order: OrderRow): string | null {
  if (!isRecord(order.metadata)) {
    return null;
  }
  const raw = order.metadata["deliveryMethodId"];
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function tryReuseExistingErliShipment(params: {
  readonly db: NonNullable<ActivityContext["db"]>;
  readonly vault: NonNullable<ActivityContext["vault"]>;
  readonly registry: ActivityContext["registry"];
  readonly order: OrderRow;
  readonly orderIntegration: IntegrationRow | undefined;
  readonly input: CreateCourierShipmentActivityInput;
  readonly effectiveIdempotencyKey: string;
}): Promise<CourierShipmentResult | null> {
  const {
    db,
    vault,
    registry,
    order,
    orderIntegration,
    effectiveIdempotencyKey,
  } = params;

  if (
    !orderIntegration ||
    orderIntegration.status !== IntegrationStatus.ACTIVE ||
    orderIntegration.provider.toUpperCase() !== CoreIntegrationProvider.ERLI
  ) {
    return null;
  }

  const plugin = registry.getPlugin(CoreIntegrationProvider.ERLI);
  const getExisting = plugin?.marketplaceExtras?.getExistingOrderShipments;
  if (!getExisting) {
    return null;
  }

  try {
    return await withFreshIntegrationCredentials(
      db,
      vault,
      orderIntegration,
      async (freshErliCreds): Promise<CourierShipmentResult | null> => {
        const existingParcels = await getExisting(
          freshErliCreds,
          order.externalOrderId,
        );
        const firstExisting = existingParcels[0];
        if (!firstExisting) {
          return null;
        }

        const parcelIds = existingParcels.map((entry) => entry.shipmentId);
        const carrier = firstExisting.carrierId.trim() || "ERLI_SHIPPING";

        const [inserted] = await db
          .insert(shipments)
          .values({
            accountId: order.accountId,
            orderId: order.id,
            integrationId: orderIntegration.id,
            idempotencyKey: effectiveIdempotencyKey,
            carrier,
            externalShipmentId: firstExisting.shipmentId,
            trackingNumber: firstExisting.waybill,
            trackingUrl: null,
            status: "CREATED",
            labelFormat: LabelFormat.PDF,
            metadata: {
              source: "ERLI_EXISTING",
              linkedMarketplaceIntegrationId: orderIntegration.id,
              createdShipmentIds: parcelIds,
              createdByOperation: false,
              packages: existingParcels.map((entry, idx) => ({
                packageIndex: idx,
                shipmentId: entry.shipmentId,
                waybill: entry.waybill === "PENDING" ? null : entry.waybill,
              })),
            },
          })
          .returning({ id: shipments.id });

        return {
          shipmentRecordId: inserted?.id ?? firstExisting.shipmentId,
          shipmentId: firstExisting.shipmentId,
          trackingNumber: firstExisting.waybill,
          trackingUrl: "",
          carrier,
          labelFormat: LabelFormat.PDF,
          source: "ERLI_EXISTING",
          createdByOperation: false,
          createdShipmentIds: parcelIds,
        };
      },
    );
  } catch (err: unknown) {
    if (err instanceof ApplicationFailure) {
      throw err;
    }
    if (err instanceof IntegrationAuthorizationError) {
      if (params.input.courierIntegrationId) {
        return null;
      }
      throw ApplicationFailure.nonRetryable(
        "Erli integration lacks permission to inspect existing parcels. Check your API key in Integrations.",
        "ErliAuthorizationError",
      );
    }
    throw err;
  }
}

export async function createBoundErliShipment(params: {
  readonly db: NonNullable<ActivityContext["db"]>;
  readonly vault: NonNullable<ActivityContext["vault"]>;
  readonly registry: ActivityContext["registry"];
  readonly order: OrderRow;
  readonly courierIntegration: IntegrationRow;
  readonly input: CreateCourierShipmentActivityInput;
  readonly effectiveIdempotencyKey: string;
}): Promise<CourierShipmentResult> {
  const {
    db,
    vault,
    registry,
    order,
    courierIntegration,
    input,
    effectiveIdempotencyKey,
  } = params;

  const plugin = registry.getPlugin(CoreIntegrationProvider.ERLI_SHIPPING);
  const createBoundShipments = plugin?.courierExtras?.createBoundShipments;
  if (!createBoundShipments) {
    throw ApplicationFailure.nonRetryable(
      `Courier plugin '${CoreIntegrationProvider.ERLI_SHIPPING}' is not registered with bound shipment creation capability.`,
      "UnsupportedProviderError",
    );
  }

  const linkedMarketplaceId =
    resolveEffectiveParentIntegrationId(courierIntegration);
  if (!linkedMarketplaceId) {
    throw ApplicationFailure.nonRetryable(
      `Courier integration '${courierIntegration.id}' is missing parentIntegrationId.`,
      "CourierConfigurationError",
    );
  }

  const [linkedMarketplace] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, linkedMarketplaceId),
        eq(integrations.accountId, order.accountId),
        eq(integrations.type, IntegrationType.MARKETPLACE),
        eq(integrations.status, IntegrationStatus.ACTIVE),
      ),
    )
    .limit(1);

  if (!linkedMarketplace) {
    throw ApplicationFailure.nonRetryable(
      `Linked active Erli marketplace integration '${linkedMarketplaceId}' was not found.`,
      "IntegrationNotFoundError",
    );
  }

  const deliveryMethodId = readOrderDeliveryMethodId(order);
  if (!deliveryMethodId) {
    throw ApplicationFailure.nonRetryable(
      `Order '${order.id}' is missing deliveryMethodId required for Przesyłki z ERLI.`,
      "MissingDeliveryMethodError",
    );
  }

  const rawPackages =
    input.packages && input.packages.length > 0
      ? input.packages
      : [input.dimensions];

  let created;
  try {
    created = await withFreshIntegrationCredentials(
      db,
      vault,
      linkedMarketplace,
      (freshErliCreds) =>
        createBoundShipments(freshErliCreds, {
          externalOrderId: order.externalOrderId,
          deliveryMethodId,
          packages: rawPackages.map((pkg) => ({
            weightKg: pkg.weightKg,
            dimensions: {
              lengthCm: pkg.lengthMm / 10,
              widthCm: pkg.widthMm / 10,
              heightCm: pkg.heightMm / 10,
            },
          })),
          reference: order.externalOrderId,
          config: courierIntegration.config,
        }),
    );
  } catch (err: unknown) {
    if (err instanceof ApplicationFailure) {
      throw err;
    }
    if (err instanceof IntegrationAuthorizationError) {
      throw ApplicationFailure.nonRetryable(
        err.message,
        "ErliAuthorizationError",
      );
    }
    if (err instanceof IntegrationError) {
      const msg = err.message;
      const status =
        "status" in err && typeof err.status === "number"
          ? err.status
          : undefined;
      if (
        status !== undefined &&
        status >= 400 &&
        status < 500 &&
        status !== 429
      ) {
        throw ApplicationFailure.nonRetryable(msg, err.name);
      }
      throw err;
    }
    throw err;
  }

  const createdShipmentIds = created.packages.map((p) => p.shipmentId);
  const [inserted] = await db
    .insert(shipments)
    .values({
      accountId: order.accountId,
      orderId: order.id,
      integrationId: courierIntegration.id,
      idempotencyKey: effectiveIdempotencyKey,
      carrier: created.carrier,
      externalShipmentId: created.shipmentId,
      trackingNumber: created.trackingNumber,
      trackingUrl: null,
      status: "CREATED",
      labelFormat: created.labelFormat,
      metadata: {
        source: "ERLI_SHIPPING",
        wzaIntegrationId: courierIntegration.id,
        linkedMarketplaceIntegrationId: linkedMarketplace.id,
        createdShipmentIds,
        createdByOperation: true,
        packages: created.packages.map((pkg) => ({
          packageIndex: pkg.packageIndex,
          shipmentId: pkg.shipmentId,
          waybill: pkg.waybill,
        })),
      },
    })
    .returning({ id: shipments.id });

  return {
    shipmentRecordId: inserted?.id ?? created.shipmentId,
    shipmentId: created.shipmentId,
    trackingNumber: created.trackingNumber,
    trackingUrl: "",
    carrier: created.carrier,
    labelFormat: created.labelFormat,
    source: "ERLI_SHIPPING",
    createdByOperation: true,
    createdShipmentIds,
  };
}
