import pino from "pino";
import { ApplicationFailure, Context } from "@temporalio/activity";
import {
  extractMarketplaceFulfillmentStatus,
  extractOrderItemImageUrl,
  extractOrderItemOfferId,
  OrderStatus,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  and,
  eq,
  fulfillOrderInventoryInTx,
  inArray,
  integrations,
  InventoryDomainError,
  isNull,
  marketplaceOffers,
  notExists,
  orderItems,
  orders,
  orderStatusHistory,
  orderSyncRuns,
  productListings,
  products,
  productVariants,
  releaseOrderInventoryInTx,
  reserveOrderInventoryInTx,
  sql,
  type DbClient,
} from "@openbase/database";
import { isRecord } from "@openbase/integrations-core";
import { loadEnv } from "../config/env";
import { registerOrderSyncSchedule } from "../scheduler";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";

const OVERLAP_BUFFER_MS = 5 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ordersActivityLogger = pino({ name: "temporal-worker:orders" });

const OMS_PROTECTED_STATUSES: ReadonlySet<OrderStatus> = new Set([
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
  OrderStatus.DELIVERED,
  OrderStatus.RETURNED,
]);

const ORDER_STATUS_BY_KEY: Readonly<Record<string, OrderStatus>> = {
  [OrderStatus.NEW]: OrderStatus.NEW,
  [OrderStatus.PAID]: OrderStatus.PAID,
  [OrderStatus.PACKED]: OrderStatus.PACKED,
  [OrderStatus.DISPATCHED]: OrderStatus.DISPATCHED,
  [OrderStatus.DELIVERED]: OrderStatus.DELIVERED,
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
    if (
      existing === OrderStatus.PACKED &&
      (incomingStatus === OrderStatus.DISPATCHED ||
        incomingStatus === OrderStatus.DELIVERED)
    ) {
      return { status: incomingStatus, changed: true };
    }
    if (
      existing === OrderStatus.DISPATCHED &&
      (incomingStatus === OrderStatus.DELIVERED ||
        incomingStatus === OrderStatus.RETURNED)
    ) {
      return { status: incomingStatus, changed: true };
    }
    if (
      existing === OrderStatus.DELIVERED &&
      incomingStatus === OrderStatus.RETURNED
    ) {
      return { status: incomingStatus, changed: true };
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
      incomingStatus === OrderStatus.DELIVERED ||
      incomingStatus === OrderStatus.CANCELLED)
  ) {
    return { status: incomingStatus, changed: true };
  }

  if (
    existing === OrderStatus.PAID &&
    (incomingStatus === OrderStatus.PACKED ||
      incomingStatus === OrderStatus.DISPATCHED ||
      incomingStatus === OrderStatus.DELIVERED ||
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

export interface StartOrderSyncRunActivityInput {
  integrationId: string;
  syncRunId?: string;
  workflowId: string;
}

export interface StartOrderSyncRunActivityOutput {
  syncRunId?: string;
  skipped: boolean;
}

export interface RecordOrderSyncPageProgressActivityInput {
  syncRunId: string;
  integrationId: string;
  fetchedDelta: number;
  persistedDelta: number;
  lastProcessedCursor: string | null;
}

export interface CompleteOrderSyncRunActivityInput {
  syncRunId: string;
}

export interface FailOrderSyncRunActivityInput {
  syncRunId: string;
  errorCode: string;
  errorMessage: string;
}

export interface SyncOrdersPageActivityInput {
  integrationId: string;
  syncRunId?: string;
  sinceIso?: string;
  cursor?: string;
  pageIndex: number;
}

export interface SyncOrdersPageActivityOutput {
  fetchedCount: number;
  persistedCount: number;
  nextCursor?: string;
  hasMore: boolean;
  resolvedSinceIso: string;
  alreadyRecorded: boolean;
  metrics: {
    allegroApiMs: number;
    dbPersistMs: number;
    pageTotalMs: number;
  };
}

type DbTransaction = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

function sanitizeOrderSyncErrorMessage(raw: string): string {
  const cleaned = raw
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(
      /(access_token|refresh_token|client_secret)=[^&\s]+/gi,
      "$1=[REDACTED]",
    )
    .trim();
  if (cleaned.length === 0) {
    return "Order synchronization failed.";
  }
  return cleaned.length > 500 ? `${cleaned.slice(0, 497)}...` : cleaned;
}

function tryActivityHeartbeat(details?: unknown): void {
  try {
    Context.current().heartbeat(details);
  } catch {
    // Heartbeat throws when activities are invoked directly in unit tests.
  }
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

  tryActivityHeartbeat({ stage: "fetch", cursor: input.cursor ?? "0" });

  const result = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => adapter.fetchOrders(decrypted, since, input.cursor),
  );

  tryActivityHeartbeat({
    stage: "fetched",
    count: result.orders.length,
    nextCursor: result.nextCursor ?? null,
  });

  return {
    orders: result.orders,
    nextCursor: result.nextCursor,
  };
}

/**
 * Persists a page of marketplace orders inside an existing database transaction
 * using batched lookups and bulk inserts while preserving exact tenant
 * isolation, OMS protected-status rules, and inventory reservation/release
 * transaction and locking semantics.
 */
export async function persistOrdersInTx(
  tx: DbTransaction,
  inputOrders: readonly CreateOrderRequest[],
): Promise<PersistOrdersActivityOutput> {
  if (inputOrders.length === 0) {
    return { persistedCount: 0, insertedIds: [] };
  }

  // Deduplicate within the same page (last occurrence wins) to avoid unique-key conflicts on bulk insert.
  const dedupedByExternalId = new Map<string, CreateOrderRequest>();
  for (const order of inputOrders) {
    dedupedByExternalId.set(order.externalOrderId, order);
  }
  const pageOrders = [...dedupedByExternalId.values()];

  const insertedIds: string[] = [];
  const now = new Date();
  const nowIso = now.toISOString();

  const accountId = pageOrders[0]?.accountId;
  const integrationId = pageOrders[0]?.integrationId;
  const offerImageByExternalId = new Map<string, string>();
  const variantImageBySku = new Map<string, string>();
  const purchaseCostByOfferId = new Map<
    string,
    { price: string; currency: string }
  >();
  const purchaseCostBySku = new Map<
    string,
    { price: string; currency: string }
  >();
  const purchaseCostByEan = new Map<
    string,
    { price: string; currency: string }
  >();

  let marketplaceLabel = "marketplace";
  if (accountId && integrationId) {
    const integrationRows = await tx
      .select({ provider: integrations.provider })
      .from(integrations)
      .where(
        and(
          eq(integrations.id, integrationId),
          eq(integrations.accountId, accountId),
        ),
      );
    const rawProvider = integrationRows[0]?.provider;
    if (typeof rawProvider === "string" && rawProvider.trim().length > 0) {
      const normalized = rawProvider.trim().toLowerCase();
      marketplaceLabel =
        normalized.charAt(0).toUpperCase() + normalized.slice(1);
    }
  }

  if (accountId && integrationId) {
    const offerIds = new Set<string>();
    const skus = new Set<string>();
    const eans = new Set<string>();
    for (const order of pageOrders) {
      for (const item of order.items ?? []) {
        skus.add(item.sku);
        if (item.ean) {
          eans.add(item.ean);
        }
        const rawOfferId = extractOrderItemOfferId(item.metadata);
        if (rawOfferId) {
          offerIds.add(rawOfferId);
        }
      }
    }

    if (offerIds.size > 0) {
      const [offerRows, listingCostRows] = await Promise.all([
        tx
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
          ),
        tx
          .select({
            externalOfferId: productListings.externalOfferId,
            purchasePriceGross: productVariants.purchasePriceGross,
            currency: productVariants.currency,
          })
          .from(productListings)
          .innerJoin(
            productVariants,
            and(
              eq(productVariants.id, productListings.variantId),
              eq(productVariants.accountId, productListings.accountId),
              isNull(productVariants.deletedAt),
            ),
          )
          .where(
            and(
              eq(productListings.accountId, accountId),
              eq(productListings.integrationId, integrationId),
              inArray(productListings.externalOfferId, [...offerIds]),
            ),
          ),
      ]);
      for (const r of offerRows) {
        if (r.imageUrl) {
          offerImageByExternalId.set(r.externalOfferId, r.imageUrl);
        }
      }
      for (const r of listingCostRows) {
        if (r.purchasePriceGross !== null) {
          purchaseCostByOfferId.set(r.externalOfferId, {
            price: r.purchasePriceGross,
            currency: r.currency,
          });
        }
      }
    }

    if (skus.size > 0) {
      const variantRows = await tx
        .select({
          sku: productVariants.sku,
          variantImageUrl: productVariants.imageUrl,
          productImageUrl: products.imageUrl,
          purchasePriceGross: productVariants.purchasePriceGross,
          currency: productVariants.currency,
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
            isNull(productVariants.deletedAt),
            inArray(productVariants.sku, [...skus]),
          ),
        );
      for (const r of variantRows) {
        const img = r.variantImageUrl ?? r.productImageUrl;
        if (img) {
          variantImageBySku.set(r.sku, img);
        }
        if (r.purchasePriceGross !== null) {
          purchaseCostBySku.set(r.sku, {
            price: r.purchasePriceGross,
            currency: r.currency,
          });
        }
      }
    }

    if (eans.size > 0) {
      const eanRows = await tx
        .select({
          ean: productVariants.ean,
          purchasePriceGross: productVariants.purchasePriceGross,
          currency: productVariants.currency,
        })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.accountId, accountId),
            isNull(productVariants.deletedAt),
            inArray(productVariants.ean, [...eans]),
          ),
        );
      for (const r of eanRows) {
        if (
          r.ean &&
          r.purchasePriceGross !== null &&
          !purchaseCostByEan.has(r.ean)
        ) {
          purchaseCostByEan.set(r.ean, {
            price: r.purchasePriceGross,
            currency: r.currency,
          });
        }
      }
    }
  }

  const resolveItemPurchaseCost = (item: {
    sku: string;
    ean?: string | null;
    metadata?: Record<string, unknown>;
  }): {
    unitPurchasePriceGross: string | null;
    unitPurchasePriceCurrency: string | null;
  } => {
    const rawOfferId = extractOrderItemOfferId(item.metadata);
    const matched =
      (rawOfferId ? purchaseCostByOfferId.get(rawOfferId) : undefined) ??
      purchaseCostBySku.get(item.sku) ??
      (item.ean ? purchaseCostByEan.get(item.ean) : undefined);
    if (!matched) {
      return {
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
      };
    }
    return {
      unitPurchasePriceGross: matched.price,
      unitPurchasePriceCurrency: matched.currency,
    };
  };

  const resolveItemImageUrl = (item: {
    sku: string;
    metadata?: Record<string, unknown>;
  }): string | null => {
    const directImage = extractOrderItemImageUrl(item.metadata);
    if (directImage) {
      return directImage;
    }
    const rawOfferId = extractOrderItemOfferId(item.metadata);
    if (rawOfferId) {
      const offerImg = offerImageByExternalId.get(rawOfferId);
      if (offerImg) return offerImg;
    }
    return variantImageBySku.get(item.sku) ?? null;
  };

  // Batch-load all existing orders for this page in a single tenant-scoped query.
  const externalOrderIds = pageOrders.map((order) => order.externalOrderId);
  const existingOrderRows =
    accountId && integrationId && externalOrderIds.length > 0
      ? await tx
          .select({
            id: orders.id,
            externalOrderId: orders.externalOrderId,
            status: orders.status,
            metadata: orders.metadata,
            externalCreatedAt: orders.externalCreatedAt,
          })
          .from(orders)
          .where(
            and(
              eq(orders.accountId, accountId),
              eq(orders.integrationId, integrationId),
              inArray(orders.externalOrderId, externalOrderIds),
            ),
          )
      : [];

  const existingByExternalId = new Map(
    existingOrderRows.map((row) => [row.externalOrderId, row]),
  );

  const newOrders: CreateOrderRequest[] = [];
  const existingPairs: Array<{
    order: CreateOrderRequest;
    existing: (typeof existingOrderRows)[number];
  }> = [];

  for (const order of pageOrders) {
    const match = existingByExternalId.get(order.externalOrderId);
    if (match) {
      existingPairs.push({ order, existing: match });
    } else {
      newOrders.push(order);
    }
  }

  // 1. Bulk-insert new orders and their line items.
  if (newOrders.length > 0) {
    const insertedOrders = await tx
      .insert(orders)
      .values(
        newOrders.map((order) => ({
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
        })),
      )
      .returning({
        id: orders.id,
        externalOrderId: orders.externalOrderId,
      });

    const insertedIdByExternalId = new Map<string, string>();
    for (let i = 0; i < insertedOrders.length; i += 1) {
      const row = insertedOrders[i];
      if (!row) continue;
      insertedIds.push(row.id);
      const extKey = row.externalOrderId ?? newOrders[i]?.externalOrderId;
      if (extKey) {
        insertedIdByExternalId.set(extKey, row.id);
      }
    }

    const newOrderHistoryEntries: Array<{
      orderId: string;
      accountId: string;
      previousStatus: string;
      newStatus: string;
      actorId: string;
      actorType: string;
      reason: string;
    }> = [];

    for (const order of newOrders) {
      const orderId = insertedIdByExternalId.get(order.externalOrderId);
      if (!orderId) continue;
      const rawFulfillment = extractMarketplaceFulfillmentStatus(
        order.metadata,
      );
      const fulfillmentSuffix = rawFulfillment
        ? ` (marketplace status: ${rawFulfillment})`
        : "";
      newOrderHistoryEntries.push({
        orderId,
        accountId: order.accountId,
        previousStatus: order.status,
        newStatus: order.status,
        actorId: "sync-orders",
        actorType: "WORKFLOW",
        reason: `Order imported from ${marketplaceLabel} with status ${order.status}${fulfillmentSuffix}.`,
      });
    }

    if (newOrderHistoryEntries.length > 0) {
      await tx.insert(orderStatusHistory).values(newOrderHistoryEntries);
    }

    const bulkItemValues: Array<{
      orderId: string;
      sku: string;
      ean: string | null;
      name: string;
      imageUrl: string | null;
      quantity: number;
      unitPriceGross: string;
      unitPurchasePriceGross: string | null;
      unitPurchasePriceCurrency: string | null;
      vatRate: string;
      metadata: Record<string, unknown>;
    }> = [];

    for (const order of newOrders) {
      const orderId = insertedIdByExternalId.get(order.externalOrderId);
      if (!orderId || !order.items || order.items.length === 0) {
        continue;
      }
      for (const item of order.items) {
        const purchaseCost = resolveItemPurchaseCost(item);
        bulkItemValues.push({
          orderId,
          sku: item.sku,
          ean: item.ean || null,
          name: item.name,
          imageUrl: resolveItemImageUrl(item),
          quantity: item.quantity,
          unitPriceGross: String(item.unitPriceGross),
          unitPurchasePriceGross: purchaseCost.unitPurchasePriceGross,
          unitPurchasePriceCurrency: purchaseCost.unitPurchasePriceCurrency,
          vatRate: String(item.vatRate ?? "23.00"),
          metadata: item.metadata || {},
        });
      }
    }

    const insertedItemsByOrderId = new Map<
      string,
      Array<{
        id: string;
        sku: string;
        ean: string | null;
        quantity: number;
        metadata: Record<string, unknown>;
      }>
    >();

    if (bulkItemValues.length > 0) {
      const insertedItems = await tx
        .insert(orderItems)
        .values(bulkItemValues)
        .returning({
          id: orderItems.id,
          orderId: orderItems.orderId,
          sku: orderItems.sku,
          ean: orderItems.ean,
          quantity: orderItems.quantity,
          metadata: orderItems.metadata,
        });

      for (const itemRow of insertedItems) {
        const list = insertedItemsByOrderId.get(itemRow.orderId) ?? [];
        list.push(itemRow);
        insertedItemsByOrderId.set(itemRow.orderId, list);
      }
    }

    // Preserve transactional inventory reservation semantics for new NEW/PAID orders.
    for (let i = 0; i < newOrders.length; i += 1) {
      const order = newOrders[i];
      if (!order) continue;
      if (
        order.status !== OrderStatus.NEW &&
        order.status !== OrderStatus.PAID
      ) {
        continue;
      }
      const orderId = insertedIdByExternalId.get(order.externalOrderId);
      if (!orderId) continue;
      const orderItemRows = insertedItemsByOrderId.get(orderId) ?? [];
      if (orderItemRows.length === 0) continue;

      if (i % 20 === 0) {
        tryActivityHeartbeat({ stage: "reserve-new", processed: i });
      }

      const { warnings } = await reserveOrderInventoryInTx(tx, {
        accountId: order.accountId,
        integrationId: order.integrationId,
        orderId,
        items: orderItemRows.map((row) => ({
          orderItemId: row.id,
          sku: row.sku,
          ean: row.ean,
          externalOfferId: extractOrderItemOfferId(row.metadata),
          quantity: row.quantity,
        })),
        actorId: "sync-orders",
        actorType: "WORKFLOW",
      });

      if (warnings.length > 0) {
        const baseMeta = isRecord(order.metadata) ? { ...order.metadata } : {};
        baseMeta["inventoryWarnings"] = warnings;
        await tx
          .update(orders)
          .set({ metadata: baseMeta, updatedAt: now })
          .where(eq(orders.id, orderId));
      }
    }
  }

  // 2. Process existing orders with batched item lookup and status-history insert.
  if (existingPairs.length > 0) {
    const resolvedPairs = existingPairs.map(({ order, existing }) => {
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
      return { order, existing, resolution, mergedMetadata };
    });

    const activeExistingOrderIds = resolvedPairs
      .filter(
        ({ resolution }) =>
          resolution.status === OrderStatus.NEW ||
          resolution.status === OrderStatus.PAID,
      )
      .map(({ existing }) => existing.id);

    const existingItemsByOrderId = new Map<
      string,
      Array<typeof orderItems.$inferSelect>
    >();
    if (activeExistingOrderIds.length > 0) {
      const existingItemRows = await tx
        .select()
        .from(orderItems)
        .where(inArray(orderItems.orderId, activeExistingOrderIds));
      for (const row of existingItemRows) {
        const list = existingItemsByOrderId.get(row.orderId) ?? [];
        list.push(row);
        existingItemsByOrderId.set(row.orderId, list);
      }
    }

    const existingOrderIds = resolvedPairs.map(({ existing }) => existing.id);
    const existingHistoryRows =
      accountId && existingOrderIds.length > 0
        ? await tx
            .select({ orderId: orderStatusHistory.orderId })
            .from(orderStatusHistory)
            .where(
              and(
                eq(orderStatusHistory.accountId, accountId),
                inArray(orderStatusHistory.orderId, existingOrderIds),
              ),
            )
        : [];
    const orderIdsWithHistory = new Set(
      existingHistoryRows
        .map((row) => row.orderId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    );

    const statusHistoryBatch: Array<{
      orderId: string;
      accountId: string;
      previousStatus: string;
      newStatus: string;
      actorId: string;
      actorType: string;
      reason: string;
    }> = [];

    for (let idx = 0; idx < resolvedPairs.length; idx += 1) {
      const entry = resolvedPairs[idx];
      if (!entry) continue;
      if (idx % 20 === 0) {
        tryActivityHeartbeat({ stage: "update-existing", processed: idx });
      }

      const { order, existing, resolution, mergedMetadata } = entry;

      const incomingExternalCreatedAt = order.externalCreatedAt
        ? new Date(order.externalCreatedAt)
        : null;
      const shouldUpdateExternalCreatedAt =
        incomingExternalCreatedAt !== null &&
        !Number.isNaN(incomingExternalCreatedAt.getTime()) &&
        (existing.externalCreatedAt === null ||
          (existing.externalCreatedAt instanceof Date &&
            incomingExternalCreatedAt.getTime() <
              existing.externalCreatedAt.getTime()));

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
          ...(shouldUpdateExternalCreatedAt && incomingExternalCreatedAt
            ? { externalCreatedAt: incomingExternalCreatedAt }
            : {}),
          updatedAt: now,
        })
        .where(eq(orders.id, existing.id));

      if (resolution.changed) {
        statusHistoryBatch.push({
          orderId: existing.id,
          accountId: order.accountId,
          previousStatus: existing.status,
          newStatus: resolution.status,
          actorId: "sync-orders",
          actorType: "WORKFLOW",
          reason: `${marketplaceLabel} sync updated status from ${existing.status} to ${resolution.status}.`,
        });
      } else if (resolution.conflict) {
        const prevMeta = isRecord(existing.metadata) ? existing.metadata : {};
        const prevConflict = prevMeta["marketplaceConflict"];
        const isDuplicateConflict =
          isRecord(prevConflict) &&
          prevConflict["type"] === resolution.conflict.type &&
          prevConflict["existingStatus"] ===
            resolution.conflict.existingStatus &&
          prevConflict["incomingStatus"] === resolution.conflict.incomingStatus;

        if (!isDuplicateConflict) {
          statusHistoryBatch.push({
            orderId: existing.id,
            accountId: order.accountId,
            previousStatus: existing.status,
            newStatus: existing.status,
            actorId: "sync-orders",
            actorType: "WORKFLOW",
            reason: `${marketplaceLabel} reported ${resolution.conflict.incomingStatus} while order was already ${existing.status}.`,
          });
        }
      } else if (!orderIdsWithHistory.has(existing.id)) {
        const rawFulfillment = extractMarketplaceFulfillmentStatus(
          order.metadata,
        );
        const fulfillmentSuffix = rawFulfillment
          ? ` (marketplace status: ${rawFulfillment})`
          : "";
        statusHistoryBatch.push({
          orderId: existing.id,
          accountId: order.accountId,
          previousStatus: resolution.status,
          newStatus: resolution.status,
          actorId: "sync-orders",
          actorType: "WORKFLOW",
          reason: `Order synced from ${marketplaceLabel} with status ${resolution.status}${fulfillmentSuffix}.`,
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
        (resolution.status === OrderStatus.DISPATCHED ||
          resolution.status === OrderStatus.DELIVERED) &&
        existing.status !== OrderStatus.DISPATCHED &&
        existing.status !== OrderStatus.DELIVERED
      ) {
        try {
          await fulfillOrderInventoryInTx(tx, {
            accountId: order.accountId,
            orderId: existing.id,
            actorId: "sync-orders",
            actorType: "WORKFLOW",
          });
        } catch (err) {
          if (err instanceof InventoryDomainError) {
            const existingWarnings = Array.isArray(
              mergedMetadata["inventoryWarnings"],
            )
              ? mergedMetadata["inventoryWarnings"]
              : [];
            mergedMetadata["inventoryWarnings"] = [
              ...existingWarnings,
              {
                code: err.code,
                message: err.message,
                detectedAt: nowIso,
              },
            ];
            await tx
              .update(orders)
              .set({ metadata: mergedMetadata, updatedAt: now })
              .where(eq(orders.id, existing.id));
          } else {
            throw err;
          }
        }
      } else if (
        resolution.status === OrderStatus.NEW ||
        resolution.status === OrderStatus.PAID
      ) {
        const orderExistingItems =
          existingItemsByOrderId.get(existing.id) ?? [];
        const existingBySku = new Map(
          orderExistingItems.map((r) => [r.sku, r]),
        );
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
            const purchaseCost = resolveItemPurchaseCost(incomingItem);
            const [insertedItem] = await tx
              .insert(orderItems)
              .values({
                orderId: existing.id,
                sku: incomingItem.sku,
                ean: incomingItem.ean || null,
                name: incomingItem.name,
                imageUrl: resolveItemImageUrl(incomingItem),
                quantity: incomingItem.quantity,
                unitPriceGross: String(incomingItem.unitPriceGross),
                unitPurchasePriceGross: purchaseCost.unitPurchasePriceGross,
                unitPurchasePriceCurrency:
                  purchaseCost.unitPurchasePriceCurrency,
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

    if (statusHistoryBatch.length > 0) {
      await tx.insert(orderStatusHistory).values(statusHistoryBatch);
    }
  }

  return {
    persistedCount: insertedIds.length,
    insertedIds,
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

  return db.transaction(async (tx) => persistOrdersInTx(tx, input.orders));
}

/**
 * Fetches, validates, maps, and persists one page of marketplace orders inside
 * a single activity so full order payloads and customer PII never enter
 * Temporal workflow history.
 *
 * Page progress counters are updated inside the same database transaction as
 * order persistence and guarded by `pages_processed === input.pageIndex` under
 * a row lock (`SELECT ... FOR UPDATE`) on `order_sync_runs`, guaranteeing
 * idempotency if the activity crashes after commit and is retried by Temporal.
 */
export async function syncOrdersPage(
  context: ActivityContext,
  input: SyncOrdersPageActivityInput,
): Promise<SyncOrdersPageActivityOutput> {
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

  const pageStartMs = Date.now();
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
  const resolvedSinceIso = since.toISOString();

  tryActivityHeartbeat({
    stage: "fetch",
    pageIndex: input.pageIndex,
    cursor: input.cursor ?? "0",
  });

  const apiStartMs = Date.now();
  const fetchedPage = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => adapter.fetchOrders(decrypted, since, input.cursor),
  );
  const allegroApiMs = Date.now() - apiStartMs;

  tryActivityHeartbeat({
    stage: "persist",
    pageIndex: input.pageIndex,
    fetchedCount: fetchedPage.orders.length,
  });

  const dbStartMs = Date.now();
  const txResult = await db.transaction(async (tx) => {
    if (input.syncRunId) {
      const [lockedRun] = await tx
        .select({
          id: orderSyncRuns.id,
          status: orderSyncRuns.status,
          pagesProcessed: orderSyncRuns.pagesProcessed,
          lastProcessedCursor: orderSyncRuns.lastProcessedCursor,
        })
        .from(orderSyncRuns)
        .where(
          and(
            eq(orderSyncRuns.id, input.syncRunId),
            eq(orderSyncRuns.integrationId, integration.id),
          ),
        )
        .for("update");

      // Idempotency guard: if this page already committed on a prior attempt
      // before an activity crash, skip re-persisting and double-counting.
      if (lockedRun && lockedRun.pagesProcessed > input.pageIndex) {
        return {
          persistedCount: 0,
          alreadyRecorded: true,
        };
      }
    }

    const persisted = await persistOrdersInTx(tx, fetchedPage.orders);

    if (input.syncRunId) {
      const now = new Date();
      await tx
        .update(orderSyncRuns)
        .set({
          fetchedCount: sql`${orderSyncRuns.fetchedCount} + ${fetchedPage.orders.length}`,
          persistedCount: sql`${orderSyncRuns.persistedCount} + ${persisted.persistedCount}`,
          pagesProcessed: sql`${orderSyncRuns.pagesProcessed} + 1`,
          lastProcessedCursor: fetchedPage.nextCursor ?? null,
          updatedAt: now,
        })
        .where(
          and(
            eq(orderSyncRuns.id, input.syncRunId),
            eq(orderSyncRuns.integrationId, integration.id),
            inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
            eq(orderSyncRuns.pagesProcessed, input.pageIndex),
          ),
        );
    }

    return {
      persistedCount: persisted.persistedCount,
      alreadyRecorded: false,
    };
  });

  const dbPersistMs = Date.now() - dbStartMs;
  const pageTotalMs = Date.now() - pageStartMs;

  ordersActivityLogger.info(
    {
      integrationId: integration.id,
      syncRunId: input.syncRunId ?? null,
      pageIndex: input.pageIndex,
      fetchedCount: txResult.alreadyRecorded ? 0 : fetchedPage.orders.length,
      persistedCount: txResult.persistedCount,
      hasMore: Boolean(fetchedPage.nextCursor),
      alreadyRecorded: txResult.alreadyRecorded,
      allegroApiMs,
      dbPersistMs,
      pageTotalMs,
    },
    "Synced marketplace orders page",
  );

  return {
    fetchedCount: txResult.alreadyRecorded ? 0 : fetchedPage.orders.length,
    persistedCount: txResult.persistedCount,
    nextCursor: fetchedPage.nextCursor,
    hasMore: Boolean(fetchedPage.nextCursor),
    resolvedSinceIso,
    alreadyRecorded: txResult.alreadyRecorded,
    metrics: {
      allegroApiMs,
      dbPersistMs,
      pageTotalMs,
    },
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

export async function startOrderSyncRun(
  context: ActivityContext,
  input: StartOrderSyncRunActivityInput,
): Promise<StartOrderSyncRunActivityOutput> {
  const { db } = context;
  if (!db) {
    return { syncRunId: input.syncRunId, skipped: false };
  }

  const now = new Date();

  if (input.syncRunId) {
    await db
      .update(orderSyncRuns)
      .set({
        status: "RUNNING",
        workflowId: input.workflowId,
        startedAt: sql`COALESCE(${orderSyncRuns.startedAt}, ${now.toISOString()}::timestamptz)`,
        updatedAt: now,
      })
      .where(
        and(
          eq(orderSyncRuns.id, input.syncRunId),
          eq(orderSyncRuns.integrationId, input.integrationId),
          inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
        ),
      );

    return { syncRunId: input.syncRunId, skipped: false };
  }

  const [integration] = await db
    .select({
      id: integrations.id,
      accountId: integrations.accountId,
      status: integrations.status,
      type: integrations.type,
    })
    .from(integrations)
    .where(eq(integrations.id, input.integrationId))
    .limit(1);

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' was not found.`,
      "NotFoundError",
    );
  }

  if (integration.status !== "ACTIVE" || integration.type !== "MARKETPLACE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not an active marketplace integration.`,
      "InactiveIntegrationError",
    );
  }

  // Partial unique index `order_sync_runs_active_integration_uidx` prevents overlapping active runs.
  // If a manual/initial run is already active, skip this scheduled tick cleanly without failing the schedule.
  const [inserted] = await db
    .insert(orderSyncRuns)
    .values({
      accountId: integration.accountId,
      integrationId: integration.id,
      workflowId: input.workflowId,
      triggerSource: "SCHEDULED",
      status: "RUNNING",
      startedAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: orderSyncRuns.id });

  if (!inserted) {
    return { syncRunId: undefined, skipped: true };
  }

  return { syncRunId: inserted.id, skipped: false };
}

export async function recordOrderSyncPageProgress(
  context: ActivityContext,
  input: RecordOrderSyncPageProgressActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(orderSyncRuns)
    .set({
      fetchedCount: sql`${orderSyncRuns.fetchedCount} + ${input.fetchedDelta}`,
      persistedCount: sql`${orderSyncRuns.persistedCount} + ${input.persistedDelta}`,
      pagesProcessed: sql`${orderSyncRuns.pagesProcessed} + 1`,
      lastProcessedCursor: input.lastProcessedCursor,
      updatedAt: now,
    })
    .where(
      and(
        eq(orderSyncRuns.id, input.syncRunId),
        eq(orderSyncRuns.integrationId, input.integrationId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );
}

export async function completeOrderSyncRun(
  context: ActivityContext,
  input: CompleteOrderSyncRunActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(orderSyncRuns)
    .set({
      status: "COMPLETED",
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(orderSyncRuns.id, input.syncRunId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );
}

export async function failOrderSyncRun(
  context: ActivityContext,
  input: FailOrderSyncRunActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(orderSyncRuns)
    .set({
      status: "FAILED",
      errorCode: input.errorCode.slice(0, 120),
      errorMessage: sanitizeOrderSyncErrorMessage(input.errorMessage),
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(orderSyncRuns.id, input.syncRunId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );
}

/**
 * Idempotently inserts a baseline `order_status_history` entry for any existing
 * non-deleted order that currently has zero history rows.
 */
export async function backfillMissingOrderStatusHistory(
  db: DbClient,
): Promise<number> {
  const BATCH_SIZE = 500;
  let totalInserted = 0;

  while (true) {
    const missingOrders = await db
      .select({
        id: orders.id,
        accountId: orders.accountId,
        status: orders.status,
        metadata: orders.metadata,
        externalCreatedAt: orders.externalCreatedAt,
        createdAt: orders.createdAt,
        provider: integrations.provider,
      })
      .from(orders)
      .leftJoin(
        integrations,
        and(
          eq(integrations.id, orders.integrationId),
          eq(integrations.accountId, orders.accountId),
        ),
      )
      .where(
        and(
          isNull(orders.deletedAt),
          notExists(
            db
              .select({ id: orderStatusHistory.id })
              .from(orderStatusHistory)
              .where(
                and(
                  eq(orderStatusHistory.orderId, orders.id),
                  eq(orderStatusHistory.accountId, orders.accountId),
                ),
              ),
          ),
        ),
      )
      .limit(BATCH_SIZE);

    if (missingOrders.length === 0) {
      break;
    }

    const values = missingOrders.map((row) => {
      const rawProvider = row.provider?.trim().toLowerCase();
      const providerLabel =
        rawProvider && rawProvider.length > 0
          ? rawProvider.charAt(0).toUpperCase() + rawProvider.slice(1)
          : "marketplace";
      const rawFulfillment = extractMarketplaceFulfillmentStatus(row.metadata);
      const fulfillmentSuffix = rawFulfillment
        ? ` (marketplace status: ${rawFulfillment})`
        : "";

      return {
        orderId: row.id,
        accountId: row.accountId,
        previousStatus: row.status,
        newStatus: row.status,
        actorId: "sync-orders",
        actorType: "WORKFLOW",
        reason: `Order imported from ${providerLabel} with status ${row.status}${fulfillmentSuffix}.`,
        createdAt: row.externalCreatedAt ?? row.createdAt,
      };
    });

    await db.insert(orderStatusHistory).values(values);
    totalInserted += values.length;

    if (missingOrders.length < BATCH_SIZE) {
      break;
    }
  }

  return totalInserted;
}

export async function startOrderSyncRunActivity(
  input: StartOrderSyncRunActivityInput,
): Promise<StartOrderSyncRunActivityOutput> {
  return startOrderSyncRun(getActivityContext(), input);
}

export async function recordOrderSyncPageProgressActivity(
  input: RecordOrderSyncPageProgressActivityInput,
): Promise<void> {
  return recordOrderSyncPageProgress(getActivityContext(), input);
}

export async function completeOrderSyncRunActivity(
  input: CompleteOrderSyncRunActivityInput,
): Promise<void> {
  return completeOrderSyncRun(getActivityContext(), input);
}

export async function failOrderSyncRunActivity(
  input: FailOrderSyncRunActivityInput,
): Promise<void> {
  return failOrderSyncRun(getActivityContext(), input);
}

export async function syncOrdersPageActivity(
  input: SyncOrdersPageActivityInput,
): Promise<SyncOrdersPageActivityOutput> {
  return syncOrdersPage(getActivityContext(), input);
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
