import {
  and,
  deliveries,
  deliveryItems,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  integrations,
  inventoryLevels,
  inventoryLots,
  isNotNull,
  isNull,
  lt,
  or,
  productBundleComponents,
  productListings,
  products,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  computeSellableStock,
  computeUnreservedStock,
  DeliveryStatus,
  ProductExpiryFilter,
  ProductStatus,
  ProductStockStatus,
  ProductVariantKind,
  StorageVariantSort,
  type FeatureFlags,
  type ListStorageVariantsResponse,
  type ProductLinkedIntegrationSummary,
  type StorageVariantRow,
  type StorageVariantsQuery,
} from "@openbase/contracts";
import { BadRequestError } from "../../lib/errors/domain-errors";
import { escapeLikePattern } from "../../lib/sql";
import { decodeOrdersCursor, encodeOrdersCursor } from "../orders.service";
import {
  computeDaysOfStockLeft,
  EXPIRED_CUTOFF_SQL,
  loadVariantOperationalMetrics,
  NEAR_EXPIRY_CUTOFF_SQL,
  toProductStatus,
} from "./hydration";

export async function listStorageVariantsOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  auth: AuthContext,
  query: StorageVariantsQuery,
): Promise<ListStorageVariantsResponse> {
  const limit = query.limit ?? 50;
  const conditions: SQL[] = [
    eq(productVariants.accountId, auth.accountId),
    eq(productVariants.kind, ProductVariantKind.STANDARD),
    isNull(productVariants.deletedAt),
    isNull(products.deletedAt),
  ];

  if (query.status) {
    conditions.push(eq(products.status, query.status));
  }

  if (query.search) {
    const pattern = `%${escapeLikePattern(query.search)}%`;
    const cond = or(
      ilike(products.name, pattern),
      ilike(productVariants.name, pattern),
      ilike(productVariants.sku, pattern),
      ilike(productVariants.ean, pattern),
    );
    if (cond) {
      conditions.push(cond);
    }
  }

  if (query.integrationId) {
    const linkedVariantIds = db
      .select({ variantId: productListings.variantId })
      .from(productListings)
      .where(
        and(
          eq(productListings.accountId, auth.accountId),
          eq(productListings.integrationId, query.integrationId),
        ),
      );
    conditions.push(inArray(productVariants.id, linkedVariantIds));
  }

  if (query.stockStatus === ProductStockStatus.IN_STOCK) {
    conditions.push(
      sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) > 0`,
    );
  } else if (query.stockStatus === ProductStockStatus.LOW_STOCK) {
    conditions.push(
      sql`(${inventoryLevels.id} IS NULL OR (${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) <= 0)`,
    );
  } else if (query.stockStatus === ProductStockStatus.BELOW_MIN_ALERT) {
    conditions.push(
      sql`${inventoryLevels.id} IS NOT NULL AND ${inventoryLevels.minStockAlert} IS NOT NULL AND GREATEST(0, ${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) < ${inventoryLevels.minStockAlert}`,
    );
  } else if (query.stockStatus === ProductStockStatus.OUT_OF_STOCK) {
    conditions.push(
      sql`(${inventoryLevels.id} IS NULL OR (${inventoryLevels.onHand} - ${inventoryLevels.reserved}) <= 0)`,
    );
  } else if (query.stockStatus === ProductStockStatus.PLANNED_INCOMING) {
    const plannedVariantIds = db
      .select({ variantId: deliveryItems.variantId })
      .from(deliveryItems)
      .innerJoin(
        deliveries,
        and(
          eq(deliveries.accountId, deliveryItems.accountId),
          eq(deliveries.id, deliveryItems.deliveryId),
        ),
      )
      .where(
        and(
          eq(deliveryItems.accountId, auth.accountId),
          eq(deliveries.status, DeliveryStatus.DRAFT),
          isNull(deliveries.deletedAt),
        ),
      );
    conditions.push(inArray(productVariants.id, plannedVariantIds));
  }

  const effectiveExpiryFilter =
    query.expiryStatus ??
    (query.nearExpiryOnly ? ProductExpiryFilter.NEAR_EXPIRY : undefined);

  if (effectiveExpiryFilter === ProductExpiryFilter.NEAR_EXPIRY) {
    const ids = db
      .select({ variantId: inventoryLots.variantId })
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.accountId, auth.accountId),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
          sql`${inventoryLots.expiresAt} <= ${NEAR_EXPIRY_CUTOFF_SQL}`,
        ),
      );
    conditions.push(inArray(productVariants.id, ids));
  } else if (effectiveExpiryFilter === ProductExpiryFilter.EXPIRED) {
    const ids = db
      .select({ variantId: inventoryLots.variantId })
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.accountId, auth.accountId),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
          sql`${inventoryLots.expiresAt} < ${EXPIRED_CUTOFF_SQL}`,
        ),
      );
    conditions.push(inArray(productVariants.id, ids));
  } else if (effectiveExpiryFilter === ProductExpiryFilter.WITH_EXPIRY) {
    const ids = db
      .select({ variantId: inventoryLots.variantId })
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.accountId, auth.accountId),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
        ),
      );
    conditions.push(inArray(productVariants.id, ids));
  } else if (effectiveExpiryFilter === ProductExpiryFilter.NO_EXPIRY) {
    const ids = db
      .select({ variantId: inventoryLots.variantId })
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.accountId, auth.accountId),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
        ),
      );
    conditions.push(sql`${productVariants.id} NOT IN (${ids})`);
  }

  const baseConditions = [...conditions];
  const sellableExprSql = sql<number>`GREATEST(0, COALESCE(${inventoryLevels.onHand}, 0) - COALESCE(${inventoryLevels.reserved}, 0) - COALESCE(${inventoryLevels.safetyStock}, 0))`;

  if (query.cursor) {
    if (query.sort === StorageVariantSort.SELLABLE_ASC) {
      let decodedSellable: { sort: string; sellable: number; id: string };
      try {
        const parsed: unknown = JSON.parse(
          Buffer.from(query.cursor, "base64url").toString("utf8"),
        );
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed) ||
          !("sort" in parsed) ||
          !("sellable" in parsed) ||
          !("id" in parsed) ||
          parsed.sort !== StorageVariantSort.SELLABLE_ASC ||
          typeof parsed.sellable !== "number" ||
          !Number.isInteger(parsed.sellable) ||
          parsed.sellable < 0 ||
          typeof parsed.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            parsed.id,
          )
        ) {
          throw new BadRequestError("Invalid pagination cursor format.");
        }
        decodedSellable = {
          sort: StorageVariantSort.SELLABLE_ASC,
          sellable: parsed.sellable,
          id: parsed.id,
        };
      } catch (err) {
        if (err instanceof BadRequestError) throw err;
        throw new BadRequestError("Invalid pagination cursor.");
      }
      const cursorCond = or(
        sql`${sellableExprSql} > ${decodedSellable.sellable}`,
        and(
          sql`${sellableExprSql} = ${decodedSellable.sellable}`,
          lt(productVariants.id, decodedSellable.id),
        ),
      );
      if (cursorCond) {
        conditions.push(cursorCond);
      }
    } else {
      const decoded = decodeOrdersCursor(query.cursor);
      const cursorCond = or(
        lt(productVariants.createdAt, decoded.createdAt),
        and(
          eq(productVariants.createdAt, decoded.createdAt),
          lt(productVariants.id, decoded.id),
        ),
      );
      if (cursorCond) {
        conditions.push(cursorCond);
      }
    }
  }

  const orderClauses =
    query.sort === StorageVariantSort.SELLABLE_ASC
      ? [sql`${sellableExprSql} ASC`, desc(productVariants.id)]
      : [desc(productVariants.createdAt), desc(productVariants.id)];

  const [rows, totalCountRow] = await Promise.all([
    db
      .select({
        variant: productVariants,
        productName: products.name,
        productStatus: products.status,
        productCategory: products.category,
        productImageUrl: products.imageUrl,
        onHand: inventoryLevels.onHand,
        reserved: inventoryLevels.reserved,
        safetyStock: inventoryLevels.safetyStock,
        minStockAlert: inventoryLevels.minStockAlert,
        revision: variantInventoryRevisions.revision,
      })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.accountId, productVariants.accountId),
          eq(products.id, productVariants.productId),
        ),
      )
      .leftJoin(
        inventoryLevels,
        and(
          eq(inventoryLevels.accountId, productVariants.accountId),
          eq(inventoryLevels.variantId, productVariants.id),
        ),
      )
      .leftJoin(
        variantInventoryRevisions,
        and(
          eq(variantInventoryRevisions.accountId, productVariants.accountId),
          eq(variantInventoryRevisions.variantId, productVariants.id),
        ),
      )
      .where(and(...conditions))
      .orderBy(...orderClauses)
      .limit(limit + 1),
    !query.cursor
      ? db
          .select({ count: sql<number>`COUNT(*)::integer` })
          .from(productVariants)
          .innerJoin(
            products,
            and(
              eq(products.accountId, productVariants.accountId),
              eq(products.id, productVariants.productId),
            ),
          )
          .leftJoin(
            inventoryLevels,
            and(
              eq(inventoryLevels.accountId, productVariants.accountId),
              eq(inventoryLevels.variantId, productVariants.id),
            ),
          )
          .where(and(...baseConditions))
          .then((res) => res[0]?.count ?? 0)
      : Promise.resolve(undefined),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const variantIds = pageRows.map((r) => r.variant.id);
  const productIds = Array.from(
    new Set(pageRows.map((r) => r.variant.productId)),
  );

  const [
    expiryRows,
    listingRows,
    bundleCountsRows,
    productVariantCountsRows,
    metricsMap,
    [summaryRow],
    [belowMinRow],
  ] = await Promise.all([
    variantIds.length > 0
      ? db
          .select({
            variantId: inventoryLots.variantId,
            nearestExpiresAt: sql<
              string | null
            >`MIN(${inventoryLots.expiresAt})::text`,
            nearExpiryQuantity: sql<number>`COALESCE(SUM(CASE WHEN ${inventoryLots.expiresAt} <= ${NEAR_EXPIRY_CUTOFF_SQL} THEN ${inventoryLots.remainingQuantity} ELSE 0 END), 0)::integer`,
          })
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.accountId, auth.accountId),
              inArray(inventoryLots.variantId, variantIds),
              gt(inventoryLots.remainingQuantity, 0),
              isNotNull(inventoryLots.expiresAt),
            ),
          )
          .groupBy(inventoryLots.variantId)
      : [],
    variantIds.length > 0
      ? db
          .select({
            variantId: productListings.variantId,
            integrationId: integrations.id,
            integrationName: integrations.name,
            integrationProvider: integrations.provider,
          })
          .from(productListings)
          .innerJoin(
            integrations,
            and(
              eq(integrations.id, productListings.integrationId),
              eq(integrations.accountId, productListings.accountId),
            ),
          )
          .where(
            and(
              eq(productListings.accountId, auth.accountId),
              inArray(productListings.variantId, variantIds),
            ),
          )
      : [],
    variantIds.length > 0
      ? db
          .select({
            componentVariantId: productBundleComponents.componentVariantId,
            count: sql<number>`COUNT(DISTINCT ${productBundleComponents.bundleVariantId})::integer`,
          })
          .from(productBundleComponents)
          .innerJoin(
            productVariants,
            and(
              eq(productVariants.accountId, productBundleComponents.accountId),
              eq(productVariants.id, productBundleComponents.bundleVariantId),
              isNull(productVariants.deletedAt),
            ),
          )
          .where(
            and(
              eq(productBundleComponents.accountId, auth.accountId),
              inArray(productBundleComponents.componentVariantId, variantIds),
            ),
          )
          .groupBy(productBundleComponents.componentVariantId)
      : [],
    productIds.length > 0
      ? db
          .select({
            productId: productVariants.productId,
            count: sql<number>`COUNT(*)::integer`,
          })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              inArray(productVariants.productId, productIds),
              isNull(productVariants.deletedAt),
              eq(productVariants.kind, ProductVariantKind.STANDARD),
            ),
          )
          .groupBy(productVariants.productId)
      : [],
    loadVariantOperationalMetrics(db, auth.accountId, variantIds),
    db
      .select({
        nearExpiryProductsCount: sql<number>`COUNT(DISTINCT ${products.id})::integer`,
        nearExpiryVariantsCount: sql<number>`COUNT(DISTINCT ${productVariants.id})::integer`,
      })
      .from(inventoryLots)
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.id, inventoryLots.variantId),
          eq(productVariants.accountId, inventoryLots.accountId),
        ),
      )
      .innerJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(inventoryLots.accountId, auth.accountId),
          eq(products.status, ProductStatus.ACTIVE),
          isNull(products.deletedAt),
          isNull(productVariants.deletedAt),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
          sql`${inventoryLots.expiresAt} <= ${NEAR_EXPIRY_CUTOFF_SQL}`,
        ),
      ),
    db
      .select({
        count: sql<number>`COUNT(DISTINCT ${productVariants.id})::integer`,
      })
      .from(inventoryLevels)
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.id, inventoryLevels.variantId),
          eq(productVariants.accountId, inventoryLevels.accountId),
        ),
      )
      .innerJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(inventoryLevels.accountId, auth.accountId),
          eq(products.status, ProductStatus.ACTIVE),
          eq(productVariants.kind, ProductVariantKind.STANDARD),
          isNull(products.deletedAt),
          isNull(productVariants.deletedAt),
          isNotNull(inventoryLevels.minStockAlert),
          sql`GREATEST(0, ${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) < ${inventoryLevels.minStockAlert}`,
        ),
      ),
  ]);

  const expiryMap = new Map(
    expiryRows.map((r) => [
      r.variantId,
      {
        nearestExpiresAt: r.nearestExpiresAt,
        nearExpiryQuantity: Number(r.nearExpiryQuantity ?? 0),
      },
    ]),
  );
  const listingCountMap = new Map<string, number>();
  const integrationsByVariant = new Map<
    string,
    Map<string, ProductLinkedIntegrationSummary>
  >();
  for (const l of listingRows) {
    listingCountMap.set(
      l.variantId,
      (listingCountMap.get(l.variantId) ?? 0) + 1,
    );
    let intMap = integrationsByVariant.get(l.variantId);
    if (!intMap) {
      intMap = new Map();
      integrationsByVariant.set(l.variantId, intMap);
    }
    if (!intMap.has(l.integrationId)) {
      intMap.set(l.integrationId, {
        integrationId: l.integrationId,
        name: l.integrationName,
        provider: l.integrationProvider,
      });
    }
  }
  const bundleCountMap = new Map(
    bundleCountsRows.map((r) => [r.componentVariantId, Number(r.count)]),
  );
  const productVariantCountMap = new Map(
    productVariantCountsRows.map((r) => [r.productId, Number(r.count)]),
  );

  const canViewPurchaseCost =
    getFeatureFlags().purchaseCost && auth.scopes.includes("analytics:read");

  const data: StorageVariantRow[] = pageRows.map((row) => {
    const v = row.variant;
    const onHand = row.onHand ?? 0;
    const reserved = row.reserved ?? 0;
    const safetyStock = row.safetyStock ?? 0;
    const minStockAlert = row.minStockAlert ?? null;
    const sellable = computeSellableStock(onHand, reserved, safetyStock);
    const expiry = expiryMap.get(v.id);
    const metrics = metricsMap.get(v.id);
    const sold7d = metrics?.sold7d ?? 0;
    const sold30d = metrics?.sold30d ?? 0;
    const intMap = integrationsByVariant.get(v.id);

    return {
      id: v.id,
      accountId: v.accountId,
      productId: v.productId,
      kind: ProductVariantKind.STANDARD,
      sku: v.sku,
      ean: v.ean,
      name: v.name,
      imageUrl: v.imageUrl,
      priceGross: v.priceGross,
      purchasePriceGross: canViewPurchaseCost ? v.purchasePriceGross : null,
      currency: v.currency,
      vatRate: v.vatRate,
      weightGrams: v.weightGrams,
      lengthMm: v.lengthMm,
      widthMm: v.widthMm,
      heightMm: v.heightMm,
      attributes: v.attributes,
      aggregateRevision: row.revision ?? 0,
      totalOnHand: onHand,
      totalReserved: reserved,
      totalUnreserved: computeUnreservedStock(onHand, reserved),
      totalSellable: sellable,
      safetyStock,
      minStockAlert,
      isBelowMinStock: minStockAlert !== null && sellable < minStockAlert,
      plannedIncomingQuantity: metrics?.plannedIncomingQuantity ?? 0,
      plannedDeliveriesCount: metrics?.plannedDeliveriesCount ?? 0,
      nextPlannedAt: metrics?.nextPlannedAt ?? null,
      sold7d,
      sold30d,
      daysOfStockLeft: computeDaysOfStockLeft(sellable, sold30d),
      lastSoldAt: metrics?.lastSoldAt ?? null,
      nearestExpiresAt: expiry?.nearestExpiresAt ?? null,
      nearExpiryQuantity: expiry?.nearExpiryQuantity ?? 0,
      listingsCount: listingCountMap.get(v.id) ?? 0,
      usedInBundlesCount: bundleCountMap.get(v.id) ?? 0,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
      productName: row.productName,
      productStatus: toProductStatus(row.productStatus),
      productCategory: row.productCategory,
      productImageUrl: row.productImageUrl,
      productVariantCount: productVariantCountMap.get(v.productId) ?? 1,
      linkedIntegrations: intMap ? Array.from(intMap.values()) : [],
    };
  });

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? query.sort === StorageVariantSort.SELLABLE_ASC
        ? Buffer.from(
            JSON.stringify({
              sort: StorageVariantSort.SELLABLE_ASC,
              sellable: computeSellableStock(
                lastRow.onHand ?? 0,
                lastRow.reserved ?? 0,
                lastRow.safetyStock ?? 0,
              ),
              id: lastRow.variant.id,
            }),
            "utf8",
          ).toString("base64url")
        : encodeOrdersCursor(lastRow.variant.createdAt, lastRow.variant.id)
      : null;
  return {
    data,
    pageInfo: {
      nextCursor,
      hasMore,
      limit,
      ...(totalCountRow !== undefined ? { totalCount: totalCountRow } : {}),
    },
    summary: {
      nearExpiryProductsCount: Number(summaryRow?.nearExpiryProductsCount ?? 0),
      nearExpiryVariantsCount: Number(summaryRow?.nearExpiryVariantsCount ?? 0),
      belowMinStockVariantsCount: Number(belowMinRow?.count ?? 0),
    },
  };
}
