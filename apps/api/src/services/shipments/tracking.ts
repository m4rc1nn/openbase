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
  isRecord,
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
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  extractAllegroPackageWaybills,
  isAllegroWzaShipmentUuid,
  normalizeExistingAllegroShipment,
} from "@openbase/integration-allegro";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import {
  resolveFreshAllegroCredentials,
  type AllegroOAuthClientConfig,
} from "./allegro-credentials";
import { resolveWzaContextByIntegrationId } from "./wza-context";

export interface TrackingServiceDeps extends AllegroOAuthClientConfig {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
}

export async function getShipmentTrackingStatus(
  deps: TrackingServiceDeps,
  auth: AuthContext,
  orderId: string,
): Promise<ShipmentTrackingResponse> {
  const { db, getVault, registry } = deps;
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

    if (
      orderWithIntegration &&
      (orderWithIntegration.orderStatus === OrderStatus.DISPATCHED ||
        orderWithIntegration.orderStatus === OrderStatus.DELIVERED) &&
      orderWithIntegration.integrationProvider.trim().toUpperCase() ===
        "ALLEGRO" &&
      orderWithIntegration.integrationStatus === "ACTIVE"
    ) {
      const decrypted = await resolveFreshAllegroCredentials({
        db,
        getVault,
        integration: {
          id: orderWithIntegration.integrationId,
          provider: orderWithIntegration.integrationProvider,
          encryptedCredentials: orderWithIntegration.encryptedCredentials,
          config: orderWithIntegration.config,
        },
        oauth: {
          allegroClientId: deps.allegroClientId,
          allegroClientSecret: deps.allegroClientSecret,
        },
      });
      const registeredAllegro = registry.getMarketplace("ALLEGRO");
      const ownsAllegroAdapter = !(
        registeredAllegro instanceof AllegroMarketplaceAdapter
      );
      const allegroAdapter =
        registeredAllegro instanceof AllegroMarketplaceAdapter
          ? registeredAllegro
          : new AllegroMarketplaceAdapter();

      let existingAllegroShipments: Awaited<
        ReturnType<AllegroMarketplaceAdapter["getExistingOrderShipments"]>
      >;
      try {
        existingAllegroShipments =
          await allegroAdapter.getExistingOrderShipments(
            decrypted,
            orderWithIntegration.externalOrderId,
          );
      } catch (err: unknown) {
        if (err instanceof AllegroAuthorizationError) {
          throw new UnprocessableEntityError(
            "Linked Allegro integration lacks order/shipment permissions. Re-authorize Allegro.",
          );
        }
        throw err;
      } finally {
        if (ownsAllegroAdapter) {
          allegroAdapter.destroy();
        }
      }

      for (const s of existingAllegroShipments) {
        const normalized = normalizeExistingAllegroShipment(s);
        if (!normalized) {
          continue;
        }
        await db
          .insert(shipments)
          .values({
            accountId: auth.accountId,
            orderId,
            integrationId: orderWithIntegration.integrationId,
            idempotencyKey: `allegro-existing:${orderWithIntegration.externalOrderId}:${normalized.waybill}`,
            carrier: normalized.carrier,
            externalShipmentId: normalized.externalShipmentId,
            trackingNumber: normalized.waybill,
            status: "IN_TRANSIT",
            metadata: {
              source: "ALLEGRO_EXISTING",
              allegroCarrierId: normalized.carrier,
              ...(normalized.wzaShipmentUuid
                ? { createdShipmentIds: [normalized.wzaShipmentUuid] }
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
      wzaAdapter,
      ownsAdapter,
    } = await resolveWzaContextByIntegrationId({
      db,
      getVault,
      registry,
      accountId: auth.accountId,
      integrationId: shipmentRow.integrationId,
      mode: source === "ALLEGRO_WZA" ? "wza" : "marketplace",
      allowInactiveCourier: true,
      allegroOAuth: {
        allegroClientId: deps.allegroClientId,
        allegroClientSecret: deps.allegroClientSecret,
      },
    });

    try {
      let resolvedCarrierId = shipmentRow.carrier;
      const waybillsSet = new Set<string>();

      for (const pkg of parsedMeta.packages) {
        const pkgWaybill =
          typeof pkg["carrierWaybill"] === "string"
            ? pkg["carrierWaybill"].trim()
            : "";
        if (pkgWaybill.length > 0) {
          waybillsSet.add(pkgWaybill);
        }
        if (
          typeof pkg["carrierId"] === "string" &&
          pkg["carrierId"].trim().length > 0
        ) {
          resolvedCarrierId = pkg["carrierId"].trim();
        }
      }

      if (
        waybillsSet.size === 0 &&
        shipmentRow.trackingNumber.trim().length > 0 &&
        shipmentRow.trackingNumber.trim() !== "PENDING"
      ) {
        waybillsSet.add(shipmentRow.trackingNumber.trim());
      }

      if (waybillsSet.size === 0) {
        const rawCreatedIds = parsedMeta.createdShipmentIds.filter((id) =>
          isAllegroWzaShipmentUuid(id),
        );
        const wzaIdsToCheck =
          rawCreatedIds.length > 0
            ? rawCreatedIds
            : isAllegroWzaShipmentUuid(shipmentRow.externalShipmentId)
              ? [shipmentRow.externalShipmentId]
              : [];

        const refreshedPackages: Array<{
          readonly packageIndex: number;
          readonly carrierId: string | null;
          readonly carrierWaybill: string | null;
          readonly shipmentId: string;
        }> = [];

        try {
          for (const wzaId of wzaIdsToCheck) {
            const details = await wzaAdapter.getShipmentDetails(
              decrypted,
              wzaId,
            );
            const extracted = extractAllegroPackageWaybills(details);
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
                shipmentId: wzaId,
              });
            }
          }
        } catch (err: unknown) {
          if (err instanceof AllegroAuthorizationError) {
            throw new UnprocessableEntityError(
              "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:read). Re-authorize Allegro.",
            );
          }
          throw err;
        }

        if (waybillsSet.size > 0) {
          const firstFoundWaybill = Array.from(waybillsSet)[0] ?? "PENDING";
          const existingMeta = isRecord(shipmentRow.metadata)
            ? shipmentRow.metadata
            : {};
          await db
            .update(shipments)
            .set({
              carrier: resolvedCarrierId,
              trackingNumber: firstFoundWaybill,
              metadata: {
                ...existingMeta,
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

      let trackingResponse;
      try {
        trackingResponse = await wzaAdapter.getCarrierTracking(
          decrypted,
          resolvedCarrierId,
          waybills,
        );
      } catch (err: unknown) {
        if (err instanceof AllegroAuthorizationError) {
          throw new UnprocessableEntityError(
            "Linked Allegro integration lacks order/shipment permissions. Re-authorize Allegro.",
          );
        }
        throw err;
      }

      const primaryWaybill = waybills[0] ?? shipmentRow.trackingNumber;
      const waybillEntry =
        trackingResponse.waybills.find((w) => w.waybill === primaryWaybill) ??
        trackingResponse.waybills[0];
      const statuses = waybillEntry?.trackingDetails?.statuses ?? [];
      const latest = statuses[statuses.length - 1];
      const code = latest?.code?.trim() || "PENDING";
      const allWaybillsDelivered =
        waybills.length > 0 &&
        waybills.every((wb) => {
          const entry = trackingResponse.waybills.find((w) => w.waybill === wb);
          const wbStatuses = entry?.trackingDetails?.statuses ?? [];
          const wbLatest = wbStatuses[wbStatuses.length - 1];
          return wbLatest?.code?.trim().toUpperCase() === "DELIVERED";
        });
      const isDelivered = allWaybillsDelivered;

      await persistShipmentTrackingProgress(db, {
        accountId: auth.accountId,
        shipmentId: shipmentRow.id,
        orderId: shipmentRow.orderId,
        currentShipmentStatus: shipmentRow.status,
        trackingCode: code,
        isDelivered,
        actorId: "carrier-tracking-sync",
        actorType: "SYSTEM",
      });

      return {
        orderId,
        shipmentId: shipmentRow.externalShipmentId,
        carrier: resolvedCarrierId,
        tracking: {
          trackingNumber: primaryWaybill,
          status: code,
          statusDescription: latest?.description ?? undefined,
          timestamp:
            latest?.occurredAt ??
            waybillEntry?.trackingDetails?.updatedAt ??
            shipmentRow.updatedAt.toISOString(),
          isDelivered,
        },
      };
    } finally {
      if (ownsAdapter) {
        wzaAdapter.destroy();
      }
    }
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
