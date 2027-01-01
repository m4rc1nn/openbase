import { and, desc, eq, isNull } from "drizzle-orm";
import {
  integrations,
  orders,
  persistShipmentTrackingProgress,
  shipments,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import {
  IntegrationAuthorizationError,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  OrderStatus,
  parseShipmentMetadata,
  resolveIntegrationBaseUrl,
  type ShipmentTrackingResponse,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { resolveFreshIntegrationCredentials } from "./integration-credentials";
import { resolveWzaContextByIntegrationId } from "./wza-context";

export interface TrackingServiceDeps {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export async function getShipmentTrackingStatus(
  deps: TrackingServiceDeps,
  auth: AuthContext,
  orderId: string,
): Promise<ShipmentTrackingResponse> {
  const { db, getVault, registry, env } = deps;
  let [shipmentRow] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.orderId, orderId),
        eq(shipments.accountId, auth.accountId),
      ),
    )
    .orderBy(desc(shipments.createdAt))
    .limit(1);

  if (!shipmentRow) {
    const [orderWithIntegration] = await db
      .select({
        orderId: orders.id,
        externalOrderId: orders.externalOrderId,
        orderStatus: orders.status,
        integrationId: integrations.id,
        integrationProvider: integrations.provider,
        integrationStatus: integrations.status,
        encryptedCredentials: integrations.encryptedCredentials,
        config: integrations.config,
      })
      .from(orders)
      .innerJoin(
        integrations,
        and(
          eq(integrations.id, orders.integrationId),
          eq(integrations.accountId, orders.accountId),
        ),
      )
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.accountId, auth.accountId),
          isNull(orders.deletedAt),
        ),
      )
      .limit(1);

    const marketplacePlugin = orderWithIntegration
      ? registry.getPlugin(orderWithIntegration.integrationProvider)
      : undefined;
    const getExistingShipments =
      marketplacePlugin?.marketplaceExtras?.getExistingOrderShipments;

    if (
      orderWithIntegration &&
      getExistingShipments &&
      (orderWithIntegration.orderStatus === OrderStatus.DISPATCHED ||
        orderWithIntegration.orderStatus === OrderStatus.DELIVERED) &&
      orderWithIntegration.integrationStatus === "ACTIVE"
    ) {
      const decrypted = await resolveFreshIntegrationCredentials({
        db,
        getVault,
        registry,
        integration: {
          id: orderWithIntegration.integrationId,
          provider: orderWithIntegration.integrationProvider,
          encryptedCredentials: orderWithIntegration.encryptedCredentials,
          config: orderWithIntegration.config,
        },
        env,
      });

      let existingShipments;
      try {
        existingShipments = await getExistingShipments(
          decrypted,
          orderWithIntegration.externalOrderId,
        );
      } catch (err: unknown) {
        if (err instanceof IntegrationAuthorizationError) {
          throw new UnprocessableEntityError(
            "Linked marketplace integration lacks order/shipment permissions. Re-authorize the integration.",
          );
        }
        throw err;
      }

      for (const s of existingShipments) {
        const waybill = s.waybill.trim();
        if (!waybill) {
          continue;
        }
        const providerKey = orderWithIntegration.integrationProvider
          .trim()
          .toLowerCase();
        await db
          .insert(shipments)
          .values({
            accountId: auth.accountId,
            orderId,
            integrationId: orderWithIntegration.integrationId,
            idempotencyKey: `${providerKey}-existing:${orderWithIntegration.externalOrderId}:${waybill}`,
            carrier: s.carrierId,
            externalShipmentId: s.shipmentId,
            trackingNumber: waybill,
            status: "IN_TRANSIT",
            metadata: {
              source: "ALLEGRO_EXISTING",
              carrierId: s.carrierId,
              ...(s.nativeShipmentId
                ? { createdShipmentIds: [s.nativeShipmentId] }
                : {}),
            },
          })
          .onConflictDoNothing();
      }

      const [reloaded] = await db
        .select()
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, orderId),
            eq(shipments.accountId, auth.accountId),
          ),
        )
        .orderBy(desc(shipments.createdAt))
        .limit(1);
      shipmentRow = reloaded;
    }
  }

  if (!shipmentRow) {
    throw new NotFoundError(`No active shipment found for order '${orderId}'.`);
  }

  const parsedMeta = parseShipmentMetadata(shipmentRow.metadata);
  const source = parsedMeta.source;

  if (source === "ALLEGRO_WZA" || source === "ALLEGRO_EXISTING") {
    const {
      decryptedCredentials: decrypted,
      courierAdapter,
      courierExtras,
    } = await resolveWzaContextByIntegrationId({
      db,
      getVault,
      registry,
      accountId: auth.accountId,
      integrationId: shipmentRow.integrationId,
      mode: source === "ALLEGRO_WZA" ? "wza" : "marketplace",
      allowInactiveCourier: true,
      env,
    });

    const isNativeId = (id: string) =>
      courierExtras.isNativeShipmentId
        ? courierExtras.isNativeShipmentId(id)
        : false;

    let resolvedCarrierId = shipmentRow.carrier;
    const waybillsSet = new Set<string>();

    for (const pkg of parsedMeta.packages) {
      const pkgWaybill = pkg.carrierWaybill?.trim() ?? "";
      if (pkgWaybill.length > 0) {
        waybillsSet.add(pkgWaybill);
      }
      if (pkg.carrierId && pkg.carrierId.trim().length > 0) {
        resolvedCarrierId = pkg.carrierId.trim();
      }
    }

    if (
      waybillsSet.size === 0 &&
      shipmentRow.trackingNumber.trim().length > 0 &&
      shipmentRow.trackingNumber.trim() !== "PENDING"
    ) {
      waybillsSet.add(shipmentRow.trackingNumber.trim());
    }

    if (waybillsSet.size === 0 && courierExtras.getShipmentPackageWaybills) {
      const rawCreatedIds = parsedMeta.createdShipmentIds.filter(isNativeId);
      const idsToCheck =
        rawCreatedIds.length > 0
          ? rawCreatedIds
          : isNativeId(shipmentRow.externalShipmentId)
            ? [shipmentRow.externalShipmentId]
            : [];

      const refreshedPackages: Array<{
        readonly packageIndex: number;
        readonly carrierId: string | null;
        readonly carrierWaybill: string | null;
        readonly shipmentId: string;
      }> = [];

      try {
        for (const extId of idsToCheck) {
          const extracted = await courierExtras.getShipmentPackageWaybills(
            decrypted,
            extId,
          );
          for (const entry of extracted) {
            if (entry.carrierId) {
              resolvedCarrierId = entry.carrierId;
            }
            if (entry.carrierWaybill) {
              waybillsSet.add(entry.carrierWaybill);
            }
            refreshedPackages.push({
              packageIndex: refreshedPackages.length,
              carrierId: entry.carrierId,
              carrierWaybill: entry.carrierWaybill,
              shipmentId: extId,
            });
          }
        }
      } catch (err: unknown) {
        if (err instanceof IntegrationAuthorizationError) {
          throw new UnprocessableEntityError(
            "Linked marketplace integration lacks shipment read permissions. Re-authorize the integration.",
          );
        }
        throw err;
      }

      if (waybillsSet.size > 0) {
        const firstFoundWaybill = Array.from(waybillsSet)[0] ?? "PENDING";
        await db
          .update(shipments)
          .set({
            carrier: resolvedCarrierId,
            trackingNumber: firstFoundWaybill,
            metadata: {
              ...shipmentRow.metadata,
              packages: refreshedPackages,
            },
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(shipments.id, shipmentRow.id),
              eq(shipments.accountId, auth.accountId),
            ),
          );
      }
    }

    const waybills = Array.from(waybillsSet);
    if (waybills.length === 0) {
      return {
        orderId,
        shipmentId: shipmentRow.externalShipmentId,
        carrier: resolvedCarrierId,
        tracking: {
          trackingNumber: "PENDING",
          status: "PENDING",
          statusDescription: "Waybill is not yet available from carrier.",
          timestamp: shipmentRow.updatedAt.toISOString(),
          isDelivered: false,
        },
      };
    }

    if (!courierAdapter.getBatchTrackingStatus) {
      throw new UnprocessableEntityError(
        `Batch tracking is not supported for carrier '${resolvedCarrierId}'.`,
      );
    }

    let trackingMap;
    try {
      trackingMap = await courierAdapter.getBatchTrackingStatus(
        decrypted,
        resolvedCarrierId,
        waybills,
      );
    } catch (err: unknown) {
      if (err instanceof IntegrationAuthorizationError) {
        throw new UnprocessableEntityError(
          "Linked marketplace integration lacks order/shipment permissions. Re-authorize the integration.",
        );
      }
      throw err;
    }

    const primaryWaybill = waybills[0] ?? shipmentRow.trackingNumber;
    const primaryTracking = trackingMap.get(primaryWaybill) ?? {
      trackingNumber: primaryWaybill,
      status: "PENDING",
      timestamp: shipmentRow.updatedAt.toISOString(),
      isDelivered: false,
    };
    const isDelivered =
      waybills.length > 0 &&
      waybills.every((wb) => trackingMap.get(wb)?.isDelivered === true);

    await persistShipmentTrackingProgress(db, {
      accountId: auth.accountId,
      shipmentId: shipmentRow.id,
      orderId: shipmentRow.orderId,
      currentShipmentStatus: shipmentRow.status,
      trackingCode: primaryTracking.status,
      isDelivered,
      actorId: "carrier-tracking-sync",
      actorType: "SYSTEM",
    });

    return {
      orderId,
      shipmentId: shipmentRow.externalShipmentId,
      carrier: resolvedCarrierId,
      tracking: {
        ...primaryTracking,
        isDelivered,
      },
    };
  }

  if (source === "ERLI_SHIPPING" || source === "ERLI_EXISTING") {
    const savedMarketplaceId =
      shipmentRow.metadata.linkedMarketplaceIntegrationId?.trim() || undefined;
    const { decryptedCredentials: decrypted, courierExtras } =
      await resolveWzaContextByIntegrationId({
        db,
        getVault,
        registry,
        accountId: auth.accountId,
        integrationId: savedMarketplaceId ?? shipmentRow.integrationId,
        mode: savedMarketplaceId
          ? "marketplace"
          : source === "ERLI_SHIPPING"
            ? "wza"
            : "marketplace",
        allowInactiveCourier: true,
        env,
      });

    if (!courierExtras.getBatchParcelTracking) {
      throw new UnprocessableEntityError(
        "Batch parcel tracking is not supported for Erli Shipping.",
      );
    }

    const parcelIds = [
      ...new Set(
        parsedMeta.createdShipmentIds.length > 0
          ? parsedMeta.createdShipmentIds
          : [shipmentRow.externalShipmentId],
      ),
    ];

    let items;
    try {
      items = await courierExtras.getBatchParcelTracking(decrypted, parcelIds);
    } catch (err: unknown) {
      if (err instanceof IntegrationAuthorizationError) {
        throw new UnprocessableEntityError(
          "Linked Erli integration lacks permission to read parcel tracking. Check your API key in Integrations.",
        );
      }
      throw err;
    }

    const byParcelId = new Map(items.map((item) => [item.shipmentId, item]));
    const primaryItem = byParcelId.get(shipmentRow.externalShipmentId);
    const isDelivered =
      parcelIds.length > 0 &&
      parcelIds.every((id) => byParcelId.get(id)?.isDelivered === true);
    const anyInTransit = parcelIds.some((id) => {
      const entry = byParcelId.get(id);
      return entry?.status === "IN_TRANSIT" || entry?.isDelivered === true;
    });
    const backfilledTracking =
      shipmentRow.trackingNumber.trim() === "PENDING" &&
      primaryItem?.trackingNumber &&
      primaryItem.trackingNumber.trim().length > 0
        ? primaryItem.trackingNumber.trim()
        : undefined;

    if (backfilledTracking) {
      await db
        .update(shipments)
        .set({
          trackingNumber: backfilledTracking,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(shipments.id, shipmentRow.id),
            eq(shipments.accountId, auth.accountId),
          ),
        );
    }

    const trackingCode = isDelivered
      ? "DELIVERED"
      : anyInTransit
        ? "IN_TRANSIT"
        : (primaryItem?.status ?? "CREATED");

    await persistShipmentTrackingProgress(db, {
      accountId: auth.accountId,
      shipmentId: shipmentRow.id,
      orderId: shipmentRow.orderId,
      currentShipmentStatus: shipmentRow.status,
      trackingCode,
      isDelivered,
      actorId: "carrier-tracking-sync",
      actorType: "SYSTEM",
    });

    return {
      orderId,
      shipmentId: shipmentRow.externalShipmentId,
      carrier: shipmentRow.carrier,
      tracking: {
        trackingNumber:
          backfilledTracking ??
          primaryItem?.trackingNumber ??
          shipmentRow.trackingNumber,
        status: trackingCode,
        ...(primaryItem?.statusDescription
          ? { statusDescription: primaryItem.statusDescription }
          : {}),
        timestamp:
          primaryItem?.timestamp ?? shipmentRow.updatedAt.toISOString(),
        isDelivered,
      },
    };
  }

  const [courier] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, shipmentRow.integrationId),
        eq(integrations.accountId, auth.accountId),
        eq(integrations.status, "ACTIVE"),
      ),
    )
    .limit(1);

  if (!courier) {
    throw new NotFoundError(
      `Active courier integration '${shipmentRow.carrier}' was not found.`,
    );
  }

  const adapter = registry.getCourier(shipmentRow.carrier);
  if (!adapter) {
    throw new UnprocessableEntityError(
      `Courier adapter '${shipmentRow.carrier}' is not registered.`,
    );
  }

  const decrypted = getVault().decrypt(courier.encryptedCredentials);
  const resolvedBaseUrl = resolveIntegrationBaseUrl(
    courier.provider,
    decrypted,
    courier.config,
  );
  if (resolvedBaseUrl) {
    decrypted.baseUrl = resolvedBaseUrl;
  }
  const tracking = await adapter.getTrackingStatus(
    decrypted,
    shipmentRow.trackingNumber,
  );

  await persistShipmentTrackingProgress(db, {
    accountId: auth.accountId,
    shipmentId: shipmentRow.id,
    orderId: shipmentRow.orderId,
    currentShipmentStatus: shipmentRow.status,
    trackingCode: tracking.status,
    isDelivered: tracking.isDelivered,
    actorId: "carrier-tracking-sync",
    actorType: "SYSTEM",
  });

  return {
    orderId,
    shipmentId: shipmentRow.externalShipmentId,
    carrier: shipmentRow.carrier,
    tracking,
  };
}
