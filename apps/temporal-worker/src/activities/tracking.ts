import pino from "pino";
import { ApplicationFailure, Context } from "@temporalio/activity";
import {
  OrderStatus,
  resolveIntegrationBaseUrl,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  and,
  asc,
  eq,
  inArray,
  integrations,
  isNull,
  ne,
  notExists,
  orders,
  orderStatusHistory,
  shipments,
  sql,
} from "@openbase/database";
import {
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
} from "@openbase/integration-allegro";
import { isRecord } from "@openbase/integrations-core";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";
import { persistOrdersInTx } from "./orders";

const trackingLogger = pino({ name: "temporal-worker:tracking" });
const ALLEGRO_TRACKING_BATCH_SIZE = 20;
const DEFAULT_MAX_SHIPMENTS = 200;
const DEFAULT_MAX_BACKFILL_ORDERS = 50;
const DEFAULT_MAX_OPEN_RECONCILE_ORDERS = 100;
const ALLEGRO_SYNC_EVENT_TYPES = [
  "FULFILLMENT_STATUS_CHANGED",
  "READY_FOR_PROCESSING",
  "BUYER_CANCELLED",
  "AUTO_CANCELLED",
] as const;

export type SyncableShipmentStatus = "IN_TRANSIT" | "DELIVERED";

const IN_TRANSIT_TRACKING_STATUSES: ReadonlySet<string> = new Set([
  "IN_TRANSIT",
  "RELEASED_FOR_DELIVERY",
  "AVAILABLE_FOR_PICKUP",
  "NOTICE_LEFT",
  "ISSUE",
  "DISPATCHED_BY_SENDER",
  "COLLECTED_FROM_SENDER",
  "TAKEN_BY_COURIER",
  "OUT_FOR_DELIVERY",
  "READY_TO_PICKUP",
]);

export interface SyncShipmentTrackingInput {
  readonly accountId?: string;
  readonly maxShipments?: number;
}

export interface SyncShipmentTrackingResult {
  readonly checkedShipments: number;
  readonly updatedShipments: number;
  readonly deliveredOrders: number;
  readonly errors: number;
  readonly hasMoreBackfill: boolean;
}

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

/**
 * Maps a raw carrier tracking status string and delivery flag into an OpenBase
 * shipment status (`IN_TRANSIT` or `DELIVERED`), or `null` if unchanged/pending.
 */
export function mapCarrierTrackingToShipmentStatus(
  trackingStatus: string,
  isDelivered: boolean,
): SyncableShipmentStatus | null {
  const normalized = trackingStatus.trim().toUpperCase();
  if (isDelivered || normalized === "DELIVERED") {
    return "DELIVERED";
  }
  if (IN_TRANSIT_TRACKING_STATUSES.has(normalized)) {
    return "IN_TRANSIT";
  }
  return null;
}

function tryHeartbeat(details?: unknown): void {
  try {
    Context.current().heartbeat(details);
  } catch {
    // Heartbeat throws when activities are invoked directly in unit tests.
  }
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let idx = 0; idx < items.length; idx += size) {
    chunks.push(items.slice(idx, idx + size));
  }
  return chunks;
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

function isAllegroTrackedShipment(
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

function resolveAllegroCarrierId(row: ActiveShipmentRow): string {
  const metaCarrierId = readMetadataString(row.metadata, "allegroCarrierId");
  if (metaCarrierId) {
    return metaCarrierId;
  }
  return row.carrier.trim() || "ALLEGRO";
}

function resolveLinkedAllegroIntegrationId(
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

async function backfillMissingAllegroShipments(
  context: ActivityContext,
  accountId?: string,
): Promise<{ readonly errors: number; readonly hasMoreBackfill: boolean }> {
  const { db, vault, registry } = context;
  if (!db || !vault || !registry) {
    return { errors: 0, hasMoreBackfill: false };
  }

  const conditions = [
    eq(orders.status, OrderStatus.DISPATCHED),
    isNull(orders.deletedAt),
    eq(integrations.provider, "ALLEGRO"),
    eq(integrations.status, "ACTIVE"),
    sql`NOT (${orders.metadata} ? 'allegroNoWaybillCheckedAt')`,
    notExists(
      db
        .select({ id: shipments.id })
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, orders.id),
            eq(shipments.accountId, orders.accountId),
          ),
        ),
    ),
  ];
  if (accountId) {
    conditions.push(eq(orders.accountId, accountId));
  }

  const missingOrders = await db
    .select({
      orderId: orders.id,
      accountId: orders.accountId,
      integrationId: orders.integrationId,
      externalOrderId: orders.externalOrderId,
      orderMetadata: orders.metadata,
      integrationStatus: integrations.status,
      integrationProvider: integrations.provider,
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
    .where(and(...conditions))
    .orderBy(asc(orders.updatedAt))
    .limit(DEFAULT_MAX_BACKFILL_ORDERS);

  if (missingOrders.length === 0) {
    return { errors: 0, hasMoreBackfill: false };
  }

  const registeredAllegro = registry.getMarketplace("ALLEGRO");
  const allegroAdapter =
    registeredAllegro instanceof AllegroMarketplaceAdapter
      ? registeredAllegro
      : new AllegroMarketplaceAdapter();

  let errors = 0;
  for (const row of missingOrders) {
    tryHeartbeat({ stage: "backfill-allegro-shipments", orderId: row.orderId });
    try {
      const existingShipments = await withFreshIntegrationCredentials(
        db,
        vault,
        {
          id: row.integrationId,
          accountId: row.accountId,
          provider: row.integrationProvider,
          encryptedCredentials: row.encryptedCredentials,
          config: row.config,
        },
        (decrypted) =>
          allegroAdapter.getExistingOrderShipments(
            decrypted,
            row.externalOrderId,
          ),
      );

      let insertedWaybills = 0;
      for (const s of existingShipments) {
        const waybill = s.waybill.trim();
        if (!waybill) {
          continue;
        }
        const carrierId = s.carrierId.trim() || "ALLEGRO";
        await db
          .insert(shipments)
          .values({
            accountId: row.accountId,
            orderId: row.orderId,
            integrationId: row.integrationId,
            idempotencyKey: `allegro-existing:${row.externalOrderId}:${waybill}`,
            carrier: carrierId,
            externalShipmentId: s.id?.trim() || waybill,
            trackingNumber: waybill,
            status: "IN_TRANSIT",
            metadata: {
              source: "ALLEGRO_EXISTING",
              allegroCarrierId: carrierId,
            },
          })
          .onConflictDoNothing();
        insertedWaybills += 1;
      }

      if (insertedWaybills === 0) {
        const baseMeta = isRecord(row.orderMetadata)
          ? { ...row.orderMetadata }
          : {};
        baseMeta["allegroNoWaybillCheckedAt"] = new Date().toISOString();
        await db
          .update(orders)
          .set({ metadata: baseMeta, updatedAt: new Date() })
          .where(
            and(
              eq(orders.id, row.orderId),
              eq(orders.accountId, row.accountId),
            ),
          );
      }
    } catch (err) {
      errors += 1;
      trackingLogger.warn(
        {
          err,
          orderId: row.orderId,
          externalOrderId: row.externalOrderId,
        },
        "Failed to backfill Allegro shipments for DISPATCHED order",
      );
    }
  }

  return {
    errors,
    hasMoreBackfill: missingOrders.length >= DEFAULT_MAX_BACKFILL_ORDERS,
  };
}

/**
 * Reconciles Allegro fulfillment statuses that do not bump `checkoutForm.updatedAt`
 * by (A) advancing an `integrations.config.allegroLastEventId` cursor on
 * `GET /order/events` and (B) polling open `NEW`/`PAID`/`PACKED` Allegro orders
 * via `GET /order/checkout-forms/{id}`.
 */
export async function reconcileAllegroFulfillmentStatuses(
  context: ActivityContext,
  accountId?: string,
): Promise<number> {
  const { db, vault, registry } = context;
  if (!db || !vault || !registry) {
    return 0;
  }

  const registeredAllegro = registry.getMarketplace("ALLEGRO");
  const allegroAdapter =
    registeredAllegro instanceof AllegroMarketplaceAdapter
      ? registeredAllegro
      : new AllegroMarketplaceAdapter();

  let errors = 0;

  // Part A: Allegro Order Events stream cursor
  const integrationConditions = [
    eq(integrations.type, "MARKETPLACE"),
    eq(integrations.provider, "ALLEGRO"),
    eq(integrations.status, "ACTIVE"),
  ];
  if (accountId) {
    integrationConditions.push(eq(integrations.accountId, accountId));
  }

  const allegroIntegrations = await db
    .select()
    .from(integrations)
    .where(and(...integrationConditions));

  for (const integration of allegroIntegrations) {
    tryHeartbeat({
      stage: "allegro-order-events",
      integrationId: integration.id,
    });
    const baseConfig = isRecord(integration.config)
      ? { ...integration.config }
      : {};
    const lastEventId =
      typeof baseConfig["allegroLastEventId"] === "string" &&
      baseConfig["allegroLastEventId"].trim().length > 0
        ? baseConfig["allegroLastEventId"].trim()
        : null;

    try {
      if (!lastEventId) {
        const stats = await withFreshIntegrationCredentials(
          db,
          vault,
          integration,
          (decrypted) => allegroAdapter.fetchOrderEventStats(decrypted),
        );
        const latestId = stats.latestEvent?.id?.trim();
        if (latestId) {
          await db
            .update(integrations)
            .set({
              config: { ...baseConfig, allegroLastEventId: latestId },
              updatedAt: new Date(),
            })
            .where(eq(integrations.id, integration.id));
        }
        continue;
      }

      const eventsResponse = await withFreshIntegrationCredentials(
        db,
        vault,
        integration,
        (decrypted) =>
          allegroAdapter.fetchOrderEvents(decrypted, {
            from: lastEventId,
            limit: 1000,
            types: ALLEGRO_SYNC_EVENT_TYPES,
          }),
      );

      if (eventsResponse.events.length === 0) {
        continue;
      }

      const affectedFormIds = [
        ...new Set(
          eventsResponse.events
            .map((e) => e.order.checkoutForm.id.trim())
            .filter((id) => id.length > 0),
        ),
      ];

      const fetchedOrders: CreateOrderRequest[] = [];
      for (const formId of affectedFormIds) {
        try {
          const order = await withFreshIntegrationCredentials(
            db,
            vault,
            integration,
            (decrypted) => allegroAdapter.fetchOrderById(decrypted, formId),
          );
          fetchedOrders.push(order);
        } catch (err) {
          errors += 1;
          trackingLogger.warn(
            { err, integrationId: integration.id, checkoutFormId: formId },
            "Failed to fetch Allegro checkout form for order event",
          );
        }
      }

      if (fetchedOrders.length > 0) {
        await db.transaction((tx) => persistOrdersInTx(tx, fetchedOrders));
      }

      const newestEventId =
        eventsResponse.events[eventsResponse.events.length - 1]?.id.trim();
      if (newestEventId) {
        await db
          .update(integrations)
          .set({
            config: { ...baseConfig, allegroLastEventId: newestEventId },
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, integration.id));
      }
    } catch (err) {
      errors += 1;
      trackingLogger.warn(
        { err, integrationId: integration.id },
        "Failed to poll Allegro order events",
      );
    }
  }

  // Part B: Reconcile open NEW / PAID / PACKED Allegro orders
  const openConditions = [
    inArray(orders.status, [
      OrderStatus.NEW,
      OrderStatus.PAID,
      OrderStatus.PACKED,
    ]),
    isNull(orders.deletedAt),
    eq(integrations.provider, "ALLEGRO"),
    eq(integrations.status, "ACTIVE"),
  ];
  if (accountId) {
    openConditions.push(eq(orders.accountId, accountId));
  }

  const openRows = await db
    .select({
      orderId: orders.id,
      externalOrderId: orders.externalOrderId,
      integrationId: orders.integrationId,
    })
    .from(orders)
    .innerJoin(
      integrations,
      and(
        eq(integrations.id, orders.integrationId),
        eq(integrations.accountId, orders.accountId),
      ),
    )
    .where(and(...openConditions))
    .orderBy(asc(orders.updatedAt))
    .limit(DEFAULT_MAX_OPEN_RECONCILE_ORDERS);

  if (openRows.length > 0) {
    const integrationById = new Map(
      allegroIntegrations.map((row) => [row.id, row]),
    );
    const openByIntegration = new Map<string, string[]>();
    for (const row of openRows) {
      const list = openByIntegration.get(row.integrationId) ?? [];
      list.push(row.externalOrderId);
      openByIntegration.set(row.integrationId, list);
    }

    for (const [integrationId, externalIds] of openByIntegration) {
      const integration = integrationById.get(integrationId);
      if (!integration) continue;
      const fetchedOrders: CreateOrderRequest[] = [];
      for (const externalOrderId of externalIds) {
        tryHeartbeat({
          stage: "reconcile-open-allegro-orders",
          integrationId,
          externalOrderId,
        });
        try {
          const order = await withFreshIntegrationCredentials(
            db,
            vault,
            integration,
            (decrypted) =>
              allegroAdapter.fetchOrderById(decrypted, externalOrderId),
          );
          fetchedOrders.push(order);
        } catch (err) {
          errors += 1;
          trackingLogger.warn(
            { err, integrationId, externalOrderId },
            "Failed to reconcile open Allegro order status",
          );
        }
      }
      if (fetchedOrders.length > 0) {
        await db.transaction((tx) => persistOrdersInTx(tx, fetchedOrders));
      }
    }
  }

  return errors;
}

export async function syncShipmentTracking(
  context: ActivityContext,
  input: SyncShipmentTrackingInput = {},
): Promise<SyncShipmentTrackingResult> {
  const { db, vault, registry } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in syncShipmentTracking.",
      "DatabaseUnavailableError",
    );
  }
  if (!vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in syncShipmentTracking.",
      "VaultUnavailableError",
    );
  }
  if (!registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in syncShipmentTracking.",
      "RegistryUnavailableError",
    );
  }

  const reconcileErrors = await reconcileAllegroFulfillmentStatuses(
    context,
    input.accountId,
  );

  const { errors: backfillErrors, hasMoreBackfill } =
    await backfillMissingAllegroShipments(context, input.accountId);
  const preTrackingErrors = reconcileErrors + backfillErrors;

  const limit = input.maxShipments ?? DEFAULT_MAX_SHIPMENTS;
  const conditions = [
    inArray(shipments.status, ["CREATED", "IN_TRANSIT"]),
    eq(orders.status, OrderStatus.DISPATCHED),
    isNull(orders.deletedAt),
    ne(shipments.trackingNumber, ""),
  ];
  if (input.accountId) {
    conditions.push(eq(shipments.accountId, input.accountId));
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
    .orderBy(asc(shipments.updatedAt))
    .limit(limit);

  if (activeRows.length === 0) {
    return {
      checkedShipments: 0,
      updatedShipments: 0,
      deliveredOrders: 0,
      errors: preTrackingErrors,
      hasMoreBackfill,
    };
  }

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

  const allegroGroups = new Map<
    string,
    {
      allegroIntegrationId: string;
      carrierId: string;
      rows: ActiveShipmentRow[];
    }
  >();
  const directRows: ActiveShipmentRow[] = [];

  for (const row of activeRows) {
    const shipmentIntegration = integrationById.get(row.integrationId);
    if (isAllegroTrackedShipment(row, shipmentIntegration?.provider)) {
      const allegroIntegrationId = resolveLinkedAllegroIntegrationId(
        row,
        shipmentIntegration?.config,
      );
      const carrierId = resolveAllegroCarrierId(row);
      const groupKey = `${allegroIntegrationId}::${carrierId}`;
      const existingGroup = allegroGroups.get(groupKey);
      if (existingGroup) {
        existingGroup.rows.push(row);
      } else {
        allegroGroups.set(groupKey, {
          allegroIntegrationId,
          carrierId,
          rows: [row],
        });
      }
    } else {
      directRows.push(row);
    }
  }

  const nextStatusByShipmentId = new Map<string, SyncableShipmentStatus>();
  let checkedShipments = 0;
  let errors = preTrackingErrors;

  const registeredWza = registry.getCourier("ALLEGRO_WZA");
  const wzaAdapter =
    registeredWza instanceof AllegroWzaCourierAdapter
      ? registeredWza
      : new AllegroWzaCourierAdapter();

  for (const group of allegroGroups.values()) {
    tryHeartbeat({ stage: "allegro-tracking", carrierId: group.carrierId });
    const allegroIntegration = integrationById.get(group.allegroIntegrationId);
    if (!allegroIntegration || allegroIntegration.status !== "ACTIVE") {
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
          allegroIntegration,
          (decrypted) =>
            wzaAdapter.getCarrierTracking(decrypted, group.carrierId, waybills),
        );

        const entryByWaybill = new Map(
          trackingResponse.waybills.map((entry) => [entry.waybill, entry]),
        );

        for (const row of chunk) {
          const entry = entryByWaybill.get(row.trackingNumber);
          const statuses = entry?.trackingDetails?.statuses ?? [];
          const latest = statuses[statuses.length - 1];
          const code = latest?.code ?? "";
          const mapped = mapCarrierTrackingToShipmentStatus(
            code,
            code.trim().toUpperCase() === "DELIVERED",
          );
          if (mapped) {
            nextStatusByShipmentId.set(row.id, mapped);
          }
        }
      } catch (err) {
        errors += chunk.length;
        trackingLogger.warn(
          {
            err,
            carrierId: group.carrierId,
            allegroIntegrationId: group.allegroIntegrationId,
            waybillCount: waybills.length,
          },
          "Failed to fetch Allegro carrier tracking batch",
        );
      }
    }
  }

  for (const row of directRows) {
    tryHeartbeat({ stage: "direct-tracking", shipmentId: row.id });
    checkedShipments += 1;
    const courierIntegration = integrationById.get(row.integrationId);
    if (!courierIntegration || courierIntegration.status !== "ACTIVE") {
      errors += 1;
      continue;
    }
    const adapter = registry.getCourier(courierIntegration.provider);
    if (!adapter) {
      errors += 1;
      continue;
    }
    try {
      const decrypted = vault.decrypt(courierIntegration.encryptedCredentials);
      const resolvedBaseUrl = resolveIntegrationBaseUrl(
        courierIntegration.provider,
        decrypted,
        courierIntegration.config,
      );
      if (resolvedBaseUrl) {
        decrypted.baseUrl = resolvedBaseUrl;
      }
      const tracking = await adapter.getTrackingStatus(
        decrypted,
        row.trackingNumber,
      );
      const mapped = mapCarrierTrackingToShipmentStatus(
        tracking.status,
        tracking.isDelivered,
      );
      if (mapped) {
        nextStatusByShipmentId.set(row.id, mapped);
      }
    } catch (err) {
      errors += 1;
      trackingLogger.warn(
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
    const nextStatus = nextStatusByShipmentId.get(row.id);
    if (!nextStatus) return false;
    if (row.status === "DELIVERED") return false;
    if (row.status === "IN_TRANSIT" && nextStatus === "IN_TRANSIT") {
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
      hasMoreBackfill,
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
  const now = new Date();

  for (const orderRows of rowsByOrderKey.values()) {
    const first = orderRows[0];
    if (!first) continue;

    await db.transaction(async (tx) => {
      for (const row of orderRows) {
        const nextStatus = nextStatusByShipmentId.get(row.id);
        if (!nextStatus) continue;
        await tx
          .update(shipments)
          .set({ status: nextStatus, updatedAt: now })
          .where(
            and(
              eq(shipments.id, row.id),
              eq(shipments.accountId, row.accountId),
            ),
          );
        updatedShipments += 1;
      }

      const activeOrderShipments = await tx
        .select({
          id: shipments.id,
          status: shipments.status,
        })
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, first.orderId),
            eq(shipments.accountId, first.accountId),
            ne(shipments.status, "CANCELLED"),
          ),
        );

      const allDelivered =
        activeOrderShipments.length > 0 &&
        activeOrderShipments.every((s) => s.status === "DELIVERED");

      if (!allDelivered) {
        return;
      }

      const [orderRow] = await tx
        .select({
          id: orders.id,
          status: orders.status,
        })
        .from(orders)
        .where(
          and(
            eq(orders.id, first.orderId),
            eq(orders.accountId, first.accountId),
          ),
        )
        .limit(1);

      if (!orderRow || orderRow.status !== OrderStatus.DISPATCHED) {
        return;
      }

      await tx
        .update(orders)
        .set({
          status: OrderStatus.DELIVERED,
          updatedAt: now,
        })
        .where(
          and(
            eq(orders.id, first.orderId),
            eq(orders.accountId, first.accountId),
          ),
        );

      await tx.insert(orderStatusHistory).values({
        orderId: first.orderId,
        accountId: first.accountId,
        previousStatus: OrderStatus.DISPATCHED,
        newStatus: OrderStatus.DELIVERED,
        actorId: "sync-tracking",
        actorType: "WORKFLOW",
        reason: "All packages delivered according to carrier tracking.",
      });

      deliveredOrders += 1;
    });
  }

  return {
    checkedShipments,
    updatedShipments,
    deliveredOrders,
    errors,
    hasMoreBackfill,
  };
}

export async function syncShipmentTrackingActivity(
  input: SyncShipmentTrackingInput = {},
): Promise<SyncShipmentTrackingResult> {
  return syncShipmentTracking(getActivityContext(), input);
}
