import pino from "pino";
import { ApplicationFailure } from "@temporalio/activity";
import { OrderStatus } from "@openbase/contracts";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  integrations,
  isNull,
  ne,
  orders,
  persistShipmentTrackingProgressInTx,
  shipments,
} from "@openbase/database";
import { AllegroWzaCourierAdapter } from "@openbase/integration-allegro";
import { isRecord } from "@openbase/integrations-core";
import { getActivityContext, type ActivityContext } from "../context";
import { withFreshIntegrationCredentials } from "../credentials";
import {
  chunkArray,
  mapCarrierTrackingToShipmentStatus,
  tryHeartbeat,
  type SyncableShipmentStatus,
  type SyncCarrierTrackingBatchInput,
  type SyncCarrierTrackingBatchResult,
} from "./shared";

const logger = pino({ name: "temporal-worker:carrier-tracking" });
const ALLEGRO_TRACKING_BATCH_SIZE = 20;
const DEFAULT_MAX_SHIPMENTS = 200;

interface ActiveShipmentRow {
  readonly id: string;
  readonly accountId: string;
  readonly orderId: string;
  readonly integrationId: string;
  readonly carrier: string;
  readonly trackingNumber: string;
  readonly status: "CREATED" | "IN_TRANSIT" | "DELIVERED" | "CANCELLED";
  readonly metadata: Record<string, unknown>;
  readonly orderIntegrationId: string;
}

function readMetadataString(
  metadata: Record<string, unknown>,
  key: string,
): string | null {
  const value = metadata[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isMarketplaceCarrierTrackedShipment(
  row: ActiveShipmentRow,
  integrationProvider: string | undefined,
): boolean {
  const provider = integrationProvider?.trim().toUpperCase();
  if (provider === "ALLEGRO" || provider === "ALLEGRO_WZA") {
    return true;
  }
  const source = readMetadataString(row.metadata, "source");
  return source === "ALLEGRO_WZA" || source === "ALLEGRO_EXISTING";
}

function resolveMarketplaceCarrierId(row: ActiveShipmentRow): string {
  const metaCarrierId = readMetadataString(row.metadata, "allegroCarrierId");
  if (metaCarrierId) {
    return metaCarrierId;
  }
  return row.carrier.trim() || "ALLEGRO";
}

function resolveLinkedMarketplaceIntegrationId(
  row: ActiveShipmentRow,
  integrationConfig: unknown,
): string {
  if (isRecord(integrationConfig)) {
    const linked = integrationConfig["linkedMarketplaceIntegrationId"];
    if (typeof linked === "string" && linked.trim().length > 0) {
      return linked.trim();
    }
  }
  return row.orderIntegrationId;
}

export async function syncCarrierTrackingBatch(
  context: ActivityContext,
  input: SyncCarrierTrackingBatchInput = {},
): Promise<SyncCarrierTrackingBatchResult> {
  const { db, vault, registry } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in syncCarrierTrackingBatch.",
      "DatabaseUnavailableError",
    );
  }
  if (!vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in syncCarrierTrackingBatch.",
      "VaultUnavailableError",
    );
  }
  if (!registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in syncCarrierTrackingBatch.",
      "RegistryUnavailableError",
    );
  }

  const limit = input.maxShipments ?? DEFAULT_MAX_SHIPMENTS;
  const conditions = [
    inArray(shipments.status, ["CREATED", "IN_TRANSIT"]),
    eq(orders.status, OrderStatus.DISPATCHED),
    isNull(shipments.cancelledAt),
    isNull(orders.deletedAt),
    ne(shipments.trackingNumber, ""),
  ];
  if (input.accountId) {
    conditions.push(eq(shipments.accountId, input.accountId));
  }
  if (input.afterShipmentId) {
    conditions.push(gt(shipments.id, input.afterShipmentId));
  }

  const activeRows: ActiveShipmentRow[] = await db
    .select({
      id: shipments.id,
      accountId: shipments.accountId,
      orderId: shipments.orderId,
      integrationId: shipments.integrationId,
      carrier: shipments.carrier,
      trackingNumber: shipments.trackingNumber,
      status: shipments.status,
      metadata: shipments.metadata,
      orderIntegrationId: orders.integrationId,
    })
    .from(shipments)
    .innerJoin(
      orders,
      and(
        eq(orders.id, shipments.orderId),
        eq(orders.accountId, shipments.accountId),
      ),
    )
    .where(and(...conditions))
    .orderBy(asc(shipments.id))
    .limit(limit);

  if (activeRows.length === 0) {
    return {
      checkedShipments: 0,
      updatedShipments: 0,
      deliveredOrders: 0,
      errors: 0,
    };
  }

  const nextAfterShipmentId =
    activeRows.length >= limit
      ? activeRows[activeRows.length - 1]?.id
      : undefined;

  const integrationIds = [
    ...new Set([
      ...activeRows.map((r) => r.integrationId),
      ...activeRows.map((r) => r.orderIntegrationId),
    ]),
  ];

  const integrationRows = await db
    .select()
    .from(integrations)
    .where(inArray(integrations.id, integrationIds));

  const integrationById = new Map(integrationRows.map((row) => [row.id, row]));

  // Scope marketplace tracking groups by accountId to prevent cross-tenant credential lookups.
  const marketplaceGroups = new Map<
    string,
    {
      accountId: string;
      marketplaceIntegrationId: string;
      carrierId: string;
      rows: ActiveShipmentRow[];
    }
  >();
  const directRows: ActiveShipmentRow[] = [];

  for (const row of activeRows) {
    const shipmentIntegration = integrationById.get(row.integrationId);
    if (
      shipmentIntegration &&
      shipmentIntegration.accountId !== row.accountId
    ) {
      logger.warn(
        {
          shipmentId: row.id,
          shipmentAccountId: row.accountId,
          integrationAccountId: shipmentIntegration.accountId,
        },
        "Skipping shipment with cross-tenant integration reference",
      );
      continue;
    }

    if (
      isMarketplaceCarrierTrackedShipment(row, shipmentIntegration?.provider)
    ) {
      const marketplaceIntegrationId = resolveLinkedMarketplaceIntegrationId(
        row,
        shipmentIntegration?.config,
      );
      const carrierId = resolveMarketplaceCarrierId(row);
      const groupKey = `${row.accountId}::${marketplaceIntegrationId}::${carrierId}`;
      const existingGroup = marketplaceGroups.get(groupKey);
      if (existingGroup) {
        existingGroup.rows.push(row);
      } else {
        marketplaceGroups.set(groupKey, {
          accountId: row.accountId,
          marketplaceIntegrationId,
          carrierId,
          rows: [row],
        });
      }
    } else {
      directRows.push(row);
    }
  }

  const trackingOutcomeByShipmentId = new Map<
    string,
    {
      readonly nextStatus: SyncableShipmentStatus;
      readonly trackingCode: string;
      readonly isDelivered: boolean;
    }
  >();
  let checkedShipments = 0;
  let errors = 0;

  if (marketplaceGroups.size > 0) {
    const registeredWza = registry.getCourier("ALLEGRO_WZA");
    const ownsWzaAdapter = !(registeredWza instanceof AllegroWzaCourierAdapter);
    const wzaAdapter =
      registeredWza instanceof AllegroWzaCourierAdapter
        ? registeredWza
        : new AllegroWzaCourierAdapter();

    try {
      for (const group of marketplaceGroups.values()) {
        tryHeartbeat({
          stage: "marketplace-tracking",
          carrierId: group.carrierId,
        });
        const marketplaceIntegration = integrationById.get(
          group.marketplaceIntegrationId,
        );
        if (
          !marketplaceIntegration ||
          marketplaceIntegration.accountId !== group.accountId ||
          marketplaceIntegration.status !== "ACTIVE"
        ) {
          errors += group.rows.length;
          continue;
        }

        const rowChunks = chunkArray(group.rows, ALLEGRO_TRACKING_BATCH_SIZE);
        for (const chunk of rowChunks) {
          const waybills = [...new Set(chunk.map((r) => r.trackingNumber))];
          checkedShipments += chunk.length;
          try {
            const trackingResponse = await withFreshIntegrationCredentials(
              db,
              vault,
              marketplaceIntegration,
              (decrypted) =>
                wzaAdapter.getCarrierTracking(
                  decrypted,
                  group.carrierId,
                  waybills,
                ),
            );

            const entryByWaybill = new Map(
              trackingResponse.waybills.map((entry) => [entry.waybill, entry]),
            );

            for (const row of chunk) {
              const entry = entryByWaybill.get(row.trackingNumber);
              const statuses = entry?.trackingDetails?.statuses ?? [];
              const latest = statuses[statuses.length - 1];
              const code = latest?.code ?? "";
              const isDelivered = code.trim().toUpperCase() === "DELIVERED";
              const mapped = mapCarrierTrackingToShipmentStatus(
                code,
                isDelivered,
              );
              if (mapped) {
                trackingOutcomeByShipmentId.set(row.id, {
                  nextStatus: mapped,
                  trackingCode: code,
                  isDelivered,
                });
              }
            }
          } catch (err) {
            errors += chunk.length;
            logger.warn(
              {
                err,
                carrierId: group.carrierId,
                marketplaceIntegrationId: group.marketplaceIntegrationId,
                waybillCount: waybills.length,
              },
              "Failed to fetch marketplace carrier tracking batch",
            );
          }
        }
      }
    } finally {
      if (ownsWzaAdapter) {
        wzaAdapter.destroy();
      }
    }
  }

  for (const row of directRows) {
    tryHeartbeat({ stage: "direct-tracking", shipmentId: row.id });
    checkedShipments += 1;
    const courierIntegration = integrationById.get(row.integrationId);
    if (
      !courierIntegration ||
      courierIntegration.accountId !== row.accountId ||
      courierIntegration.status !== "ACTIVE"
    ) {
      errors += 1;
      continue;
    }
    const adapter = registry.getCourier(courierIntegration.provider);
    if (!adapter) {
      errors += 1;
      continue;
    }
    try {
      const tracking = await withFreshIntegrationCredentials(
        db,
        vault,
        courierIntegration,
        (decrypted) => adapter.getTrackingStatus(decrypted, row.trackingNumber),
      );
      const mapped = mapCarrierTrackingToShipmentStatus(
        tracking.status,
        tracking.isDelivered,
      );
      if (mapped) {
        trackingOutcomeByShipmentId.set(row.id, {
          nextStatus: mapped,
          trackingCode: tracking.status,
          isDelivered: tracking.isDelivered,
        });
      }
    } catch (err) {
      errors += 1;
      logger.warn(
        {
          err,
          shipmentId: row.id,
          carrier: row.carrier,
        },
        "Failed to fetch direct courier tracking status",
      );
    }
  }

  const rowsToUpdate = activeRows.filter((row) => {
    const outcome = trackingOutcomeByShipmentId.get(row.id);
    if (!outcome) return false;
    if (row.status === "DELIVERED") return false;
    if (row.status === "IN_TRANSIT" && outcome.nextStatus === "IN_TRANSIT") {
      return false;
    }
    return true;
  });

  if (rowsToUpdate.length === 0) {
    return {
      checkedShipments,
      updatedShipments: 0,
      deliveredOrders: 0,
      errors,
      nextAfterShipmentId,
    };
  }

  const rowsByOrderKey = new Map<string, ActiveShipmentRow[]>();
  for (const row of rowsToUpdate) {
    const key = `${row.accountId}::${row.orderId}`;
    const list = rowsByOrderKey.get(key);
    if (list) {
      list.push(row);
    } else {
      rowsByOrderKey.set(key, [row]);
    }
  }

  let updatedShipments = 0;
  let deliveredOrders = 0;

  for (const orderRows of rowsByOrderKey.values()) {
    const txCounts = await db.transaction(async (tx) => {
      let txUpdatedShipments = 0;
      let txDeliveredOrders = 0;

      for (const row of orderRows) {
        const outcome = trackingOutcomeByShipmentId.get(row.id);
        if (!outcome) continue;

        const res = await persistShipmentTrackingProgressInTx(tx, {
          accountId: row.accountId,
          shipmentId: row.id,
          orderId: row.orderId,
          currentShipmentStatus: row.status,
          trackingCode: outcome.trackingCode,
          isDelivered: outcome.isDelivered,
          actorId: "sync-tracking",
          actorType: "WORKFLOW",
        });

        if (res.shipmentUpdated) {
          txUpdatedShipments += 1;
        }
        if (res.orderDelivered) {
          txDeliveredOrders += 1;
        }
      }

      return { txUpdatedShipments, txDeliveredOrders };
    });

    updatedShipments += txCounts.txUpdatedShipments;
    deliveredOrders += txCounts.txDeliveredOrders;
  }

  return {
    checkedShipments,
    updatedShipments,
    deliveredOrders,
    errors,
    nextAfterShipmentId,
  };
}

export async function syncCarrierTrackingBatchActivity(
  input: SyncCarrierTrackingBatchInput = {},
): Promise<SyncCarrierTrackingBatchResult> {
  return syncCarrierTrackingBatch(getActivityContext(), input);
}
