import { ApplicationFailure } from "@temporalio/activity";
import { OrderStatus, type CreateOrderRequest } from "@openbase/contracts";
import {
  and,
  eq,
  inArray,
  integrations,
  marketplaceOffers,
  orderItems,
  orders,
  orderStatusHistory,
  products,
  productVariants,
  releaseOrderInventoryInTx,
  reserveOrderInventoryInTx,
} from "@openbase/database";
import { isRecord } from "@openbase/integrations-core";
import { loadEnv } from "../config/env";
import { registerOrderSyncSchedule } from "../scheduler";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";

const OVERLAP_BUFFER_MS = 5 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const OMS_PROTECTED_STATUSES: ReadonlySet<OrderStatus> = new Set([
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
  OrderStatus.RETURNED,
]);

const ORDER_STATUS_BY_KEY: Readonly<Record<string, OrderStatus>> = {
  [OrderStatus.NEW]: OrderStatus.NEW,
  [OrderStatus.PAID]: OrderStatus.PAID,
  [OrderStatus.PACKED]: OrderStatus.PACKED,
  [OrderStatus.DISPATCHED]: OrderStatus.DISPATCHED,
  [OrderStatus.CANCELLED]: OrderStatus.CANCELLED,
  [OrderStatus.RETURNED]: OrderStatus.RETURNED,
};

export interface MarketplaceConflictWarning {
  readonly type: "MARKETPLACE_CANCELLATION_CONFLICT";
  readonly existingStatus: string;
  readonly incomingStatus: OrderStatus;
  readonly detectedAt: string;
}

export interface InboundStatusResolution {
  readonly status: OrderStatus;
  readonly changed: boolean;
  readonly conflict?: MarketplaceConflictWarning;
}

/**
 * Pure policy function resolving inbound marketplace status updates against
 * OpenBase's OMS-owned fulfillment state.
 *
 * - Payment confirmation can progress NEW -> PAID.
 * - Buyer cancellation can progress NEW or PAID -> CANCELLED.
 * - Warehouse/shipment progress (PACKED, DISPATCHED, RETURNED) is never
 *   overwritten by inbound sync; if the marketplace reports CANCELLED, a
 *   structured conflict warning is returned for operator review.
 */
export function resolveInboundOrderStatus(
  existingStatus: string,
  incomingStatus: OrderStatus,
  nowIso: string = new Date().toISOString(),
): InboundStatusResolution {
  const normalizedKey = existingStatus.trim().toUpperCase();
  const existing = ORDER_STATUS_BY_KEY[normalizedKey];

  if (!existing) {
    return { status: incomingStatus, changed: true };
  }

  if (existing === incomingStatus) {
    return { status: incomingStatus, changed: false };
  }

  if (OMS_PROTECTED_STATUSES.has(existing)) {
    if (incomingStatus === OrderStatus.CANCELLED) {
      return {
        status: existing,
        changed: false,
        conflict: {
          type: "MARKETPLACE_CANCELLATION_CONFLICT",
          existingStatus: existing,
          incomingStatus,
          detectedAt: nowIso,
        },
      };
    }
    return { status: existing, changed: false };
  }

  if (existing === OrderStatus.CANCELLED) {
    return { status: OrderStatus.CANCELLED, changed: false };
  }

  if (
    existing === OrderStatus.NEW &&
    (incomingStatus === OrderStatus.PAID ||
      incomingStatus === OrderStatus.PACKED ||
      incomingStatus === OrderStatus.DISPATCHED ||
      incomingStatus === OrderStatus.CANCELLED)
  ) {
    return { status: incomingStatus, changed: true };
  }

  if (
    existing === OrderStatus.PAID &&
    (incomingStatus === OrderStatus.PACKED ||
      incomingStatus === OrderStatus.DISPATCHED ||
      incomingStatus === OrderStatus.CANCELLED)
  ) {
    return { status: incomingStatus, changed: true };
  }

  return { status: existing, changed: false };
}

export function resolveOrderSyncSince(options: {
  readonly explicitSinceIso?: string;
  readonly lastSyncAt?: Date | null;
  readonly initialLookbackDays?: number;
  readonly now?: Date;
}): Date {
  if (options.explicitSinceIso) {
    const parsed = new Date(options.explicitSinceIso);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  const nowMs = (options.now ?? new Date()).getTime();
  if (options.lastSyncAt && !Number.isNaN(options.lastSyncAt.getTime())) {
    return new Date(options.lastSyncAt.getTime() - OVERLAP_BUFFER_MS);
  }

  const lookbackDays = options.initialLookbackDays ?? 30;
  return new Date(nowMs - lookbackDays * MS_PER_DAY);
}

function mergeOrderMetadataWithConflict(
  existingMetadata: unknown,
  incomingMetadata: unknown,
  conflict?: MarketplaceConflictWarning,
): Record<string, unknown> {
  const base = isRecord(existingMetadata) ? { ...existingMetadata } : {};
  const incoming = isRecord(incomingMetadata) ? incomingMetadata : {};
  const merged: Record<string, unknown> = {
    ...base,
    ...incoming,
  };

  if (!conflict) {
    return merged;
  }

  const existingConflict = base["marketplaceConflict"];
  if (
    isRecord(existingConflict) &&
    existingConflict["type"] === conflict.type &&
    existingConflict["existingStatus"] === conflict.existingStatus &&
    existingConflict["incomingStatus"] === conflict.incomingStatus
  ) {
    merged["marketplaceConflict"] = existingConflict;
    return merged;
  }

  merged["marketplaceConflict"] = conflict;
  return merged;
}

export interface FetchMarketplaceOrdersActivityInput {
  integrationId: string;
  sinceIso?: string;
  cursor?: string;
}

export interface FetchMarketplaceOrdersActivityOutput {
  orders: CreateOrderRequest[];
  nextCursor?: string;
}

export interface PersistOrdersActivityInput {
  integrationId: string;
  orders: CreateOrderRequest[];
}

export interface PersistOrdersActivityOutput {
  persistedCount: number;
  insertedIds: string[];
}

export interface MarkIntegrationSyncedActivityInput {
  integrationId: string;
  syncedAtIso?: string;
}

export interface EnsureOrderSyncScheduleActivityInput {
  integrationId: string;
}

export async function fetchMarketplaceOrders(
  context: ActivityContext,
  input: FetchMarketplaceOrdersActivityInput,
): Promise<FetchMarketplaceOrdersActivityOutput> {
  const { db, vault, registry } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (!vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in activity context.",
      "VaultUnavailableError",
    );
  }

  if (!registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in activity context.",
      "RegistryUnavailableError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' was not found.`,
      "NotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active (current status: ${integration.status}).`,
      "InactiveIntegrationError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace provider '${integration.provider}' is not supported.`,
      "UnsupportedProviderError",
    );
  }

  const env = loadEnv();
  const since = resolveOrderSyncSince({
    explicitSinceIso: input.sinceIso,
    lastSyncAt: integration.lastSyncAt,
    initialLookbackDays: env.ORDER_SYNC_INITIAL_LOOKBACK_DAYS,
  });

  const result = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => adapter.fetchOrders(decrypted, since, input.cursor),
  );

  return {
    orders: result.orders,
    nextCursor: result.nextCursor,
  };
}

export async function persistOrders(
  context: ActivityContext,
  input: PersistOrdersActivityInput,
): Promise<PersistOrdersActivityOutput> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (input.orders.length === 0) {
    return { persistedCount: 0, insertedIds: [] };
  }

  const insertedIds: string[] = [];
  const now = new Date();
  const nowIso = now.toISOString();

  await db.transaction(async (tx) => {
    const accountId = input.orders[0]?.accountId;
    const integrationId = input.orders[0]?.integrationId;
    const offerImageByExternalId = new Map<string, string>();
    const variantImageBySku = new Map<string, string>();

    if (accountId && integrationId) {
      const offerIds = new Set<string>();
      const skus = new Set<string>();
      for (const order of input.orders) {
        for (const item of order.items ?? []) {
          skus.add(item.sku);
          const meta = isRecord(item.metadata) ? item.metadata : {};
          const rawOfferId = meta["externalOfferId"] ?? meta["allegroOfferId"];
          if (typeof rawOfferId === "string" && rawOfferId.length > 0) {
            offerIds.add(rawOfferId);
          }
        }
      }

      if (offerIds.size > 0) {
        const offerRows = await tx
          .select({
            externalOfferId: marketplaceOffers.externalOfferId,
            imageUrl: marketplaceOffers.imageUrl,
          })
          .from(marketplaceOffers)
          .where(
            and(
              eq(marketplaceOffers.accountId, accountId),
              eq(marketplaceOffers.integrationId, integrationId),
              inArray(marketplaceOffers.externalOfferId, [...offerIds]),
            ),
          );
        for (const r of offerRows) {
          if (r.imageUrl) {
            offerImageByExternalId.set(r.externalOfferId, r.imageUrl);
          }
        }
      }

      if (skus.size > 0) {
        const variantRows = await tx
          .select({
            sku: productVariants.sku,
            variantImageUrl: productVariants.imageUrl,
            productImageUrl: products.imageUrl,
          })
          .from(productVariants)
          .innerJoin(
            products,
            and(
              eq(products.id, productVariants.productId),
              eq(products.accountId, productVariants.accountId),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, accountId),
              inArray(productVariants.sku, [...skus]),
            ),
          );
        for (const r of variantRows) {
          const img = r.variantImageUrl ?? r.productImageUrl;
          if (img) {
            variantImageBySku.set(r.sku, img);
          }
        }
      }
    }

    const resolveItemImageUrl = (item: {
      sku: string;
      metadata?: Record<string, unknown>;
    }): string | null => {
      const meta = isRecord(item.metadata) ? item.metadata : {};
      if (typeof meta["imageUrl"] === "string" && meta["imageUrl"].trim()) {
        return meta["imageUrl"].trim();
      }
      const rawOfferId = meta["externalOfferId"] ?? meta["allegroOfferId"];
      if (typeof rawOfferId === "string") {
        const offerImg = offerImageByExternalId.get(rawOfferId);
        if (offerImg) return offerImg;
      }
      return variantImageBySku.get(item.sku) ?? null;
    };
    for (const order of input.orders) {
      const existingRows = await tx
        .select({
          id: orders.id,
          status: orders.status,
          metadata: orders.metadata,
        })
        .from(orders)
        .where(
          and(
            eq(orders.integrationId, order.integrationId),
            eq(orders.externalOrderId, order.externalOrderId),
          ),
        )
        .limit(1);

      const existing = existingRows[0];

      if (!existing) {
        const [inserted] = await tx
          .insert(orders)
          .values({
            accountId: order.accountId,
            integrationId: order.integrationId,
            externalOrderId: order.externalOrderId,
            status: order.status,
            paymentStatus: order.paymentStatus,
            customerName: order.customerName,
            customerEmail: order.customerEmail,
            customerPhone: order.customerPhone || null,
            deliveryAddress: order.deliveryAddress,
            invoiceAddress: order.invoiceAddress || null,
            pickupPointId: order.pickupPointId || null,
            totalGross: String(order.totalGross),
            currency: order.currency || "PLN",
            metadata: order.metadata || {},
            externalCreatedAt: order.externalCreatedAt
              ? new Date(order.externalCreatedAt)
              : null,
            updatedAt: now,
          })
          .returning({ id: orders.id });

        if (!inserted) {
          continue;
        }

        insertedIds.push(inserted.id);

        if (order.items && order.items.length > 0) {
          const insertedItems = await tx
            .insert(orderItems)
            .values(
              order.items.map((item) => ({
                orderId: inserted.id,
                sku: item.sku,
                ean: item.ean || null,
                name: item.name,
                imageUrl: resolveItemImageUrl(item),
                quantity: item.quantity,
                unitPriceGross: String(item.unitPriceGross),
                vatRate: String(item.vatRate ?? "23.00"),
                metadata: item.metadata || {},
              })),
            )
            .returning({
              id: orderItems.id,
              sku: orderItems.sku,
              ean: orderItems.ean,
              quantity: orderItems.quantity,
              metadata: orderItems.metadata,
            });

          if (
            order.status === OrderStatus.NEW ||
            order.status === OrderStatus.PAID
          ) {
            const { warnings } = await reserveOrderInventoryInTx(tx, {
              accountId: order.accountId,
              integrationId: order.integrationId,
              orderId: inserted.id,
              items: insertedItems.map((row) => {
                const meta = isRecord(row.metadata) ? row.metadata : {};
                const rawOfferId =
                  meta["externalOfferId"] ?? meta["allegroOfferId"];
                return {
                  orderItemId: row.id,
                  sku: row.sku,
                  ean: row.ean,
                  externalOfferId:
                    typeof rawOfferId === "string" ? rawOfferId : null,
                  quantity: row.quantity,
                };
              }),
              actorId: "sync-orders",
              actorType: "WORKFLOW",
            });

            if (warnings.length > 0) {
              const baseMeta = isRecord(order.metadata)
                ? { ...order.metadata }
                : {};
              baseMeta["inventoryWarnings"] = warnings;
              await tx
                .update(orders)
                .set({ metadata: baseMeta, updatedAt: now })
                .where(eq(orders.id, inserted.id));
            }
          }
        }
        continue;
      }

      const resolution = resolveInboundOrderStatus(
        existing.status,
        order.status,
        nowIso,
      );
      const mergedMetadata = mergeOrderMetadataWithConflict(
        existing.metadata,
        order.metadata,
        resolution.conflict,
      );

      await tx
        .update(orders)
        .set({
          status: resolution.status,
          paymentStatus: order.paymentStatus,
          customerName: order.customerName,
          customerEmail: order.customerEmail,
          customerPhone: order.customerPhone || null,
          deliveryAddress: order.deliveryAddress,
          invoiceAddress: order.invoiceAddress || null,
          pickupPointId: order.pickupPointId || null,
          totalGross: String(order.totalGross),
          currency: order.currency || "PLN",
          metadata: mergedMetadata,
          updatedAt: now,
        })
        .where(eq(orders.id, existing.id));

      if (resolution.changed) {
        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          accountId: order.accountId,
          previousStatus: existing.status,
          newStatus: resolution.status,
          actorId: "sync-orders",
          actorType: "WORKFLOW",
          reason: `Inbound marketplace sync updated status from ${existing.status} to ${resolution.status}.`,
        });
      }

      insertedIds.push(existing.id);

      if (
        resolution.status === OrderStatus.CANCELLED &&
        existing.status !== OrderStatus.CANCELLED
      ) {
        await releaseOrderInventoryInTx(tx, {
          accountId: order.accountId,
          orderId: existing.id,
          reason: "Inbound marketplace order cancelled.",
          actorId: "sync-orders",
          actorType: "WORKFLOW",
        });
      } else if (
        resolution.status === OrderStatus.NEW ||
        resolution.status === OrderStatus.PAID
      ) {
        const existingItemRows = await tx
          .select()
          .from(orderItems)
          .where(eq(orderItems.orderId, existing.id));

        const existingBySku = new Map(existingItemRows.map((r) => [r.sku, r]));
        const syncedItemsForReservation: Array<{
          orderItemId: string;
          sku: string;
          ean: string | null;
          externalOfferId: string | null;
          quantity: number;
        }> = [];

        for (const incomingItem of order.items ?? []) {
          const incomingMeta = isRecord(incomingItem.metadata)
            ? incomingItem.metadata
            : {};
          const rawIncomingOfferId =
            incomingMeta["externalOfferId"] ?? incomingMeta["allegroOfferId"];
          const incomingOfferId =
            typeof rawIncomingOfferId === "string" ? rawIncomingOfferId : null;

          const match = existingBySku.get(incomingItem.sku);
          if (match) {
            if (
              match.quantity !== incomingItem.quantity ||
              match.name !== incomingItem.name ||
              match.ean !== (incomingItem.ean || null)
            ) {
              await tx
                .update(orderItems)
                .set({
                  ean: incomingItem.ean || null,
                  name: incomingItem.name,
                  quantity: incomingItem.quantity,
                  unitPriceGross: String(incomingItem.unitPriceGross),
                  vatRate: String(incomingItem.vatRate ?? "23.00"),
                  metadata: incomingItem.metadata || {},
                })
                .where(eq(orderItems.id, match.id));
            }
            syncedItemsForReservation.push({
              orderItemId: match.id,
              sku: incomingItem.sku,
              ean: incomingItem.ean || null,
              externalOfferId: incomingOfferId,
              quantity: incomingItem.quantity,
            });
          } else {
            const [insertedItem] = await tx
              .insert(orderItems)
              .values({
                orderId: existing.id,
                sku: incomingItem.sku,
                ean: incomingItem.ean || null,
                name: incomingItem.name,
                quantity: incomingItem.quantity,
                unitPriceGross: String(incomingItem.unitPriceGross),
                vatRate: String(incomingItem.vatRate ?? "23.00"),
                metadata: incomingItem.metadata || {},
              })
              .returning({
                id: orderItems.id,
                sku: orderItems.sku,
                ean: orderItems.ean,
                quantity: orderItems.quantity,
              });
            if (insertedItem) {
              syncedItemsForReservation.push({
                orderItemId: insertedItem.id,
                sku: insertedItem.sku,
                ean: insertedItem.ean,
                externalOfferId: incomingOfferId,
                quantity: insertedItem.quantity,
              });
            }
          }
        }

        if (syncedItemsForReservation.length > 0) {
          const { warnings } = await reserveOrderInventoryInTx(tx, {
            accountId: order.accountId,
            integrationId: order.integrationId,
            orderId: existing.id,
            items: syncedItemsForReservation,
            actorId: "sync-orders",
            actorType: "WORKFLOW",
          });
          if (warnings.length > 0) {
            await tx
              .update(orders)
              .set({
                metadata: {
                  ...mergedMetadata,
                  inventoryWarnings: warnings,
                },
                updatedAt: now,
              })
              .where(eq(orders.id, existing.id));
          }
        }
      }
    }
  });

  return {
    persistedCount: insertedIds.length,
    insertedIds,
  };
}

export async function markIntegrationSynced(
  context: ActivityContext,
  input: MarkIntegrationSyncedActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  const syncedAt = input.syncedAtIso ? new Date(input.syncedAtIso) : new Date();
  await db
    .update(integrations)
    .set({
      lastSyncAt: syncedAt,
      updatedAt: syncedAt,
    })
    .where(eq(integrations.id, input.integrationId));
}

export async function ensureOrderSyncSchedule(
  context: ActivityContext,
  input: EnsureOrderSyncScheduleActivityInput,
): Promise<void> {
  if (!context.getTemporalClient) {
    return;
  }

  const env = loadEnv();
  const client = await context.getTemporalClient();
  await registerOrderSyncSchedule({
    client,
    integrationId: input.integrationId,
    intervalMinutes: env.ORDER_SYNC_INTERVAL_MINUTES,
    taskQueue: env.TEMPORAL_TASK_QUEUE,
  });
}

export async function fetchMarketplaceOrdersActivity(
  input: FetchMarketplaceOrdersActivityInput,
): Promise<FetchMarketplaceOrdersActivityOutput> {
  const context = getActivityContext();
  return fetchMarketplaceOrders(context, input);
}

export async function persistOrdersActivity(
  input: PersistOrdersActivityInput,
): Promise<PersistOrdersActivityOutput> {
  const context = getActivityContext();
  return persistOrders(context, input);
}

export async function markIntegrationSyncedActivity(
  input: MarkIntegrationSyncedActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return markIntegrationSynced(context, input);
}

export async function ensureOrderSyncScheduleActivity(
  input: EnsureOrderSyncScheduleActivityInput,
): Promise<void> {
  const context = getActivityContext();
  return ensureOrderSyncSchedule(context, input);
}
