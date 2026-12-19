import pino from "pino";
import { ApplicationFailure } from "@temporalio/activity";
import {
  OrderStatus,
  parseShipmentMetadata,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  and,
  asc,
  auditLogs,
  eq,
  inArray,
  integrations,
  isNull,
  notExists,
  orders,
  shipmentCommands,
  shipments,
  sql,
} from "@openbase/database";
import {
  AllegroMarketplaceAdapter,
  normalizeExistingAllegroShipment,
} from "@openbase/integration-allegro";
import { isRecord } from "@openbase/integrations-core";
import { getActivityContext, type ActivityContext } from "../context";
import { withFreshIntegrationCredentials } from "../credentials";
import { persistOrdersInTx } from "../orders";
import {
  tryHeartbeat,
  type ReconcileMarketplaceTrackingInput,
  type ReconcileMarketplaceTrackingResult,
} from "./shared";

const logger = pino({ name: "temporal-worker:allegro-reconciliation" });
const DEFAULT_MAX_BACKFILL_ORDERS = 50;
const DEFAULT_MAX_OPEN_RECONCILE_ORDERS = 100;
const WZA_RECONCILE_GRACE_MS = 2 * 60 * 1000;
const ALLEGRO_EVENTS_PAGE_LIMIT = 100;
const ALLEGRO_SYNC_EVENT_TYPES = [
  "FULFILLMENT_STATUS_CHANGED",
  "READY_FOR_PROCESSING",
  "BUYER_CANCELLED",
  "AUTO_CANCELLED",
] as const;

function resolveAllegroAdapter(context: ActivityContext): {
  readonly adapter: AllegroMarketplaceAdapter;
  readonly ownsAdapter: boolean;
} {
  const registered = context.registry?.getMarketplace("ALLEGRO");
  if (registered instanceof AllegroMarketplaceAdapter) {
    return { adapter: registered, ownsAdapter: false };
  }
  return { adapter: new AllegroMarketplaceAdapter(), ownsAdapter: true };
}

export async function backfillMissingAllegroShipments(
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

  const { adapter: allegroAdapter, ownsAdapter } =
    resolveAllegroAdapter(context);
  let errors = 0;
  let processedCount = 0;

  try {
    for (const row of missingOrders) {
      tryHeartbeat({
        stage: "backfill-allegro-shipments",
        orderId: row.orderId,
      });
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
          const normalized = normalizeExistingAllegroShipment(s);
          if (!normalized) {
            continue;
          }
          await db
            .insert(shipments)
            .values({
              accountId: row.accountId,
              orderId: row.orderId,
              integrationId: row.integrationId,
              idempotencyKey: `allegro-existing:${row.externalOrderId}:${normalized.waybill}`,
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
          insertedWaybills += 1;
        }

        if (insertedWaybills === 0) {
          const checkedAt = new Date().toISOString();
          const patch = JSON.stringify({
            allegroNoWaybillCheckedAt: checkedAt,
          });
          await db
            .update(orders)
            .set({
              metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || ${patch}::jsonb`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(orders.id, row.orderId),
                eq(orders.accountId, row.accountId),
              ),
            );
        }
        processedCount += 1;
      } catch (err) {
        errors += 1;
        logger.warn(
          {
            err,
            orderId: row.orderId,
            externalOrderId: row.externalOrderId,
          },
          "Failed to backfill Allegro shipments for DISPATCHED order",
        );
      }
    }
  } finally {
    if (ownsAdapter) {
      allegroAdapter.destroy();
    }
  }

  return {
    errors,
    hasMoreBackfill:
      missingOrders.length >= DEFAULT_MAX_BACKFILL_ORDERS && processedCount > 0,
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

  const { adapter: allegroAdapter, ownsAdapter } =
    resolveAllegroAdapter(context);
  let errors = 0;

  try {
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
      const baseConfig = isRecord(integration.config) ? integration.config : {};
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
                config: sql`jsonb_set(coalesce(${integrations.config}, '{}'::jsonb), '{allegroLastEventId}', to_jsonb(${latestId}::text), true)`,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(integrations.id, integration.id),
                  eq(integrations.accountId, integration.accountId),
                ),
              );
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
              limit: ALLEGRO_EVENTS_PAGE_LIMIT,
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
        let allFormFetchesSucceeded = true;

        for (const formId of affectedFormIds) {
          tryHeartbeat({
            stage: "allegro-order-events-fetch",
            integrationId: integration.id,
            formId,
          });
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
            allFormFetchesSucceeded = false;
            logger.warn(
              { err, integrationId: integration.id, checkoutFormId: formId },
              "Failed to fetch Allegro checkout form for order event",
            );
          }
        }

        if (fetchedOrders.length > 0) {
          await db.transaction((tx) => persistOrdersInTx(tx, fetchedOrders));
        }

        // Only advance the event cursor if every affected checkoutForm in this batch
        // was fetched and persisted without error, preventing silent event loss.
        const newestEventId = allFormFetchesSucceeded
          ? eventsResponse.events[eventsResponse.events.length - 1]?.id.trim()
          : undefined;

        if (newestEventId) {
          await db
            .update(integrations)
            .set({
              config: sql`jsonb_set(coalesce(${integrations.config}, '{}'::jsonb), '{allegroLastEventId}', to_jsonb(${newestEventId}::text), true)`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(integrations.id, integration.id),
                eq(integrations.accountId, integration.accountId),
              ),
            );
        }
      } catch (err) {
        errors += 1;
        logger.warn(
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
            logger.warn(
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
  } finally {
    if (ownsAdapter) {
      allegroAdapter.destroy();
    }
  }

  return errors;
}

/**
 * Reconciles active `CREATED` Allegro shipments (`ALLEGRO_WZA` / `ALLEGRO_EXISTING`)
 * against Allegro's checkout-form shipments endpoint. When a shipment was deleted
 * directly in Allegro's seller panel, marks the local `shipments` row and any
 * linked `SUCCESS` `shipment_commands` rows as `CANCELLED`.
 */
export async function reconcileCancelledAllegroShipments(
  context: ActivityContext,
  accountId?: string,
): Promise<number> {
  const { db, vault, registry } = context;
  if (!db || !vault || !registry) {
    return 0;
  }

  const conditions = [
    eq(shipments.status, "CREATED"),
    isNull(shipments.cancelledAt),
    isNull(orders.deletedAt),
    inArray(orders.status, [
      OrderStatus.NEW,
      OrderStatus.PAID,
      OrderStatus.PACKED,
    ]),
    eq(integrations.provider, "ALLEGRO"),
    eq(integrations.status, "ACTIVE"),
  ];
  if (accountId) {
    conditions.push(eq(shipments.accountId, accountId));
  }

  const candidateRows = await db
    .select({
      shipmentId: shipments.id,
      accountId: shipments.accountId,
      orderId: shipments.orderId,
      externalShipmentId: shipments.externalShipmentId,
      trackingNumber: shipments.trackingNumber,
      shipmentMetadata: shipments.metadata,
      createdAt: shipments.createdAt,
      externalOrderId: orders.externalOrderId,
      integrationId: integrations.id,
      integrationProvider: integrations.provider,
      encryptedCredentials: integrations.encryptedCredentials,
      config: integrations.config,
    })
    .from(shipments)
    .innerJoin(
      orders,
      and(
        eq(orders.id, shipments.orderId),
        eq(orders.accountId, shipments.accountId),
      ),
    )
    .innerJoin(
      integrations,
      and(
        eq(integrations.id, orders.integrationId),
        eq(integrations.accountId, orders.accountId),
      ),
    )
    .where(and(...conditions))
    .orderBy(asc(shipments.updatedAt))
    .limit(50);

  const allegroRows = candidateRows.filter((row) => {
    const parsed = parseShipmentMetadata(row.shipmentMetadata);
    return (
      parsed.source === "ALLEGRO_WZA" || parsed.source === "ALLEGRO_EXISTING"
    );
  });

  if (allegroRows.length === 0) {
    return 0;
  }

  const byOrderId = new Map<string, typeof allegroRows>();
  for (const row of allegroRows) {
    const group = byOrderId.get(row.orderId) ?? [];
    group.push(row);
    byOrderId.set(row.orderId, group);
  }

  const { adapter: allegroAdapter, ownsAdapter } =
    resolveAllegroAdapter(context);
  let errors = 0;

  try {
    for (const [orderId, group] of byOrderId.entries()) {
      const first = group[0];
      if (!first) {
        continue;
      }

      tryHeartbeat({
        stage: "reconcile-cancelled-allegro-shipments",
        orderId,
      });

      try {
        const existingShipments = await withFreshIntegrationCredentials(
          db,
          vault,
          {
            id: first.integrationId,
            accountId: first.accountId,
            provider: first.integrationProvider,
            encryptedCredentials: first.encryptedCredentials,
            config: first.config,
          },
          (decrypted) =>
            allegroAdapter.getExistingOrderShipments(
              decrypted,
              first.externalOrderId,
            ),
        );

        const activeIds = new Set(
          existingShipments
            .map((s) => s.id?.trim())
            .filter((v): v is string => Boolean(v)),
        );
        const activeWaybills = new Set(
          existingShipments
            .map((s) => s.waybill.trim())
            .filter((v) => v.length > 0),
        );

        for (const row of group) {
          const parsedMeta = parseShipmentMetadata(row.shipmentMetadata);
          let stillPresent: boolean;
          if (parsedMeta.source === "ALLEGRO_WZA") {
            const withinGraceWindow =
              row.createdAt instanceof Date &&
              Date.now() - row.createdAt.getTime() < WZA_RECONCILE_GRACE_MS;
            // Allegro One Box / Allegro Delivery wraps carrier waybills (e.g. ORLEN)
            // under an AD0... wrapper waybill on checkout-forms/{id}/shipments.
            stillPresent = withinGraceWindow || existingShipments.length > 0;
          } else {
            stillPresent =
              activeIds.has(row.externalShipmentId.trim()) ||
              activeWaybills.has(row.trackingNumber.trim());
          }

          if (stillPresent) {
            continue;
          }

          const now = new Date();
          await db.transaction(async (tx) => {
            await tx
              .update(shipments)
              .set({
                status: "CANCELLED",
                cancelledAt: now,
                updatedAt: now,
              })
              .where(
                and(
                  eq(shipments.id, row.shipmentId),
                  eq(shipments.accountId, row.accountId),
                  isNull(shipments.cancelledAt),
                ),
              );

            await tx
              .update(shipmentCommands)
              .set({
                status: "CANCELLED",
                updatedAt: now,
              })
              .where(
                and(
                  eq(shipmentCommands.accountId, row.accountId),
                  eq(shipmentCommands.orderId, row.orderId),
                  eq(shipmentCommands.status, "SUCCESS"),
                ),
              );

            await tx.insert(auditLogs).values({
              accountId: row.accountId,
              actorId: "temporal-worker",
              actorType: "WORKFLOW",
              action: "SHIPMENT_CANCELLED",
              resource: "order",
              resourceId: row.orderId,
              changes: {
                shipmentId: row.shipmentId,
                externalShipmentId: row.externalShipmentId,
                trackingNumber: row.trackingNumber,
                source: parsedMeta.source,
                reason: "Shipment no longer present on Allegro checkout form.",
              },
            });
          });
        }
      } catch (err) {
        errors += 1;
        logger.warn(
          {
            err,
            orderId,
            externalOrderId: first.externalOrderId,
          },
          "Failed to reconcile cancelled Allegro shipment",
        );
      }
    }
  } finally {
    if (ownsAdapter) {
      allegroAdapter.destroy();
    }
  }

  return errors;
}

export async function reconcileMarketplaceTracking(
  context: ActivityContext,
  input: ReconcileMarketplaceTrackingInput = {},
): Promise<ReconcileMarketplaceTrackingResult> {
  if (!context.db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in reconcileMarketplaceTracking.",
      "DatabaseUnavailableError",
    );
  }
  if (!context.vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in reconcileMarketplaceTracking.",
      "VaultUnavailableError",
    );
  }
  if (!context.registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in reconcileMarketplaceTracking.",
      "RegistryUnavailableError",
    );
  }

  const reconcileErrors = await reconcileAllegroFulfillmentStatuses(
    context,
    input.accountId,
  );
  const cancelledCheckErrors = await reconcileCancelledAllegroShipments(
    context,
    input.accountId,
  );
  const { errors: backfillErrors, hasMoreBackfill } =
    await backfillMissingAllegroShipments(context, input.accountId);

  return {
    errors: reconcileErrors + cancelledCheckErrors + backfillErrors,
    hasMoreBackfill,
  };
}

export async function reconcileMarketplaceTrackingActivity(
  input: ReconcileMarketplaceTrackingInput = {},
): Promise<ReconcileMarketplaceTrackingResult> {
  return reconcileMarketplaceTracking(getActivityContext(), input);
}
