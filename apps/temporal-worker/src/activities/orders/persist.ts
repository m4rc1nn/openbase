import { ApplicationFailure } from "@temporalio/activity";
import {
  extractMarketplaceFulfillmentStatus,
  extractOrderItemImageUrl,
  extractOrderItemOfferId,
  OrderStatus,
  type AuditActorType,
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
  productBundleComponents,
  productListings,
  products,
  productVariants,
  releaseOrderInventoryInTx,
  reserveOrderInventoryInTx,
  type DbClient,
} from "@openbase/database";
import type { ActivityContext } from "../context";
import {
  mergeOrderMetadataWithConflict,
  resolveInboundOrderStatus,
  tryActivityHeartbeat,
} from "./status-resolution";
import type {
  DbTransaction,
  PersistOrdersActivityInput,
  PersistOrdersActivityOutput,
} from "./types";

function parseOptionalDispatchDeadline(value: string | undefined): Date | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms);
}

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

    const bundleIdsToRollUp = new Set<string>();
    const bundleCurrencyById = new Map<string, string>();
    const bundleOfferKeys = new Map<string, string[]>();
    const bundleSkuKeys = new Map<string, string[]>();
    const bundleEanKeys = new Map<string, string[]>();

    const registerBundleKey = (
      map: Map<string, string[]>,
      key: string,
      bundleId: string,
    ) => {
      const list = map.get(key) ?? [];
      list.push(bundleId);
      map.set(key, list);
    };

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
            variantId: productVariants.id,
            kind: productVariants.kind,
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
        } else if (r.kind === "BUNDLE") {
          bundleIdsToRollUp.add(r.variantId);
          bundleCurrencyById.set(r.variantId, r.currency);
          registerBundleKey(bundleOfferKeys, r.externalOfferId, r.variantId);
        }
      }
    }

    if (skus.size > 0) {
      const variantRows = await tx
        .select({
          variantId: productVariants.id,
          kind: productVariants.kind,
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
        } else if (r.kind === "BUNDLE") {
          bundleIdsToRollUp.add(r.variantId);
          bundleCurrencyById.set(r.variantId, r.currency);
          registerBundleKey(bundleSkuKeys, r.sku, r.variantId);
        }
      }
    }

    if (eans.size > 0) {
      const eanRows = await tx
        .select({
          variantId: productVariants.id,
          kind: productVariants.kind,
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
        } else if (
          r.ean &&
          r.kind === "BUNDLE" &&
          !purchaseCostByEan.has(r.ean)
        ) {
          bundleIdsToRollUp.add(r.variantId);
          bundleCurrencyById.set(r.variantId, r.currency);
          registerBundleKey(bundleEanKeys, r.ean, r.variantId);
        }
      }
    }

    if (bundleIdsToRollUp.size > 0) {
      const componentRows = await tx
        .select({
          bundleVariantId: productBundleComponents.bundleVariantId,
          quantity: productBundleComponents.quantity,
          purchasePriceGross: productVariants.purchasePriceGross,
          currency: productVariants.currency,
        })
        .from(productBundleComponents)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, productBundleComponents.componentVariantId),
            eq(productVariants.accountId, productBundleComponents.accountId),
            isNull(productVariants.deletedAt),
          ),
        )
        .where(
          and(
            eq(productBundleComponents.accountId, accountId),
            inArray(productBundleComponents.bundleVariantId, [
              ...bundleIdsToRollUp,
            ]),
          ),
        );

      const componentsByBundle = new Map<
        string,
        {
          quantity: number;
          purchasePriceGross: string | null;
          currency: string;
        }[]
      >();
      for (const row of componentRows) {
        const list = componentsByBundle.get(row.bundleVariantId) ?? [];
        list.push({
          quantity: row.quantity,
          purchasePriceGross: row.purchasePriceGross,
          currency: row.currency,
        });
        componentsByBundle.set(row.bundleVariantId, list);
      }

      const rolledUpByBundleId = new Map<
        string,
        { price: string; currency: string }
      >();
      for (const [bundleId, comps] of componentsByBundle.entries()) {
        const bundleCurrency = bundleCurrencyById.get(bundleId);
        if (!bundleCurrency || comps.length === 0) continue;
        let total = 0;
        let complete = true;
        for (const comp of comps) {
          if (
            comp.purchasePriceGross === null ||
            comp.currency !== bundleCurrency
          ) {
            complete = false;
            break;
          }
          const parsed = Number(comp.purchasePriceGross);
          if (!Number.isFinite(parsed) || parsed < 0) {
            complete = false;
            break;
          }
          total += comp.quantity * parsed;
        }
        if (complete) {
          rolledUpByBundleId.set(bundleId, {
            price: total.toFixed(2),
            currency: bundleCurrency,
          });
        }
      }

      for (const [offerId, bIds] of bundleOfferKeys.entries()) {
        if (purchaseCostByOfferId.has(offerId)) continue;
        for (const bId of bIds) {
          const cost = rolledUpByBundleId.get(bId);
          if (cost) {
            purchaseCostByOfferId.set(offerId, cost);
            break;
          }
        }
      }
      for (const [sku, bIds] of bundleSkuKeys.entries()) {
        if (purchaseCostBySku.has(sku)) continue;
        for (const bId of bIds) {
          const cost = rolledUpByBundleId.get(bId);
          if (cost) {
            purchaseCostBySku.set(sku, cost);
            break;
          }
        }
      }
      for (const [ean, bIds] of bundleEanKeys.entries()) {
        if (purchaseCostByEan.has(ean)) continue;
        for (const bId of bIds) {
          const cost = rolledUpByBundleId.get(bId);
          if (cost) {
            purchaseCostByEan.set(ean, cost);
            break;
          }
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
          buyerLogin: order.metadata?.buyerLogin ?? null,
          deliveryMethod: order.metadata?.deliveryMethod ?? null,
          dispatchDeadline: parseOptionalDispatchDeadline(
            order.metadata?.dispatchDeadline,
          ),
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
      previousStatus: (typeof orderStatusHistory.$inferInsert)["previousStatus"];
      newStatus: (typeof orderStatusHistory.$inferInsert)["newStatus"];
      actorId: string;
      actorType: AuditActorType;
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
        await tx
          .update(orders)
          .set({
            metadata: {
              ...order.metadata,
              inventoryWarnings: warnings.map((w) => ({ ...w })),
            },
            updatedAt: now,
          })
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
      previousStatus: (typeof orderStatusHistory.$inferInsert)["previousStatus"];
      newStatus: (typeof orderStatusHistory.$inferInsert)["newStatus"];
      actorId: string;
      actorType: AuditActorType;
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
          buyerLogin: mergedMetadata.buyerLogin ?? null,
          deliveryMethod: mergedMetadata.deliveryMethod ?? null,
          dispatchDeadline: parseOptionalDispatchDeadline(
            mergedMetadata.dispatchDeadline,
          ),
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
        const prevConflict = existing.metadata?.marketplaceConflict;
        const isDuplicateConflict =
          prevConflict !== undefined &&
          prevConflict.type === resolution.conflict.type &&
          prevConflict.existingStatus === resolution.conflict.existingStatus &&
          prevConflict.incomingStatus === resolution.conflict.incomingStatus;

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
              mergedMetadata.inventoryWarnings,
            )
              ? mergedMetadata.inventoryWarnings
              : [];
            const updatedMetadata = {
              ...mergedMetadata,
              inventoryWarnings: [
                ...existingWarnings,
                {
                  code: err.code,
                  message: err.message,
                  detectedAt: nowIso,
                },
              ],
            };
            await tx
              .update(orders)
              .set({ metadata: updatedMetadata, updatedAt: now })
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
          const incomingOfferId =
            incomingItem.metadata?.externalOfferId ?? null;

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
                  inventoryWarnings: warnings.map((w) => ({ ...w })),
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
        actorType: "WORKFLOW" as const,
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
