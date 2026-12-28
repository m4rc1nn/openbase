import {
  and,
  asc,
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
  marketplaceOffers,
  or,
  productListings,
  products,
  productVariants,
  sql,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  DeliveryStatus,
  ProductExpiryFilter,
  ProductStatus,
  ProductStockStatus,
  ProductVariantKind,
  type ListProductsResponse,
  type ProductDetailResponse,
  type ProductListQuery,
} from "@openbase/contracts";
import { NotFoundError } from "../../lib/errors/domain-errors";
import { escapeLikePattern } from "../../lib/sql";
import { decodeOrdersCursor, encodeOrdersCursor } from "../orders.service";
import {
  EXPIRED_CUTOFF_SQL,
  hydrateProductSummaries,
  NEAR_EXPIRY_CUTOFF_SQL,
  toProductListingDto,
} from "./hydration";

export async function listProductsOperation(
  db: DbClient,
  auth: AuthContext,
  query: ProductListQuery,
): Promise<ListProductsResponse> {
  const limit = query.limit ?? 50;
  const conditions: SQL[] = [
    eq(products.accountId, auth.accountId),
    isNull(products.deletedAt),
  ];

  if (query.status) {
    conditions.push(eq(products.status, query.status));
  }

  if (query.kind === ProductVariantKind.STANDARD) {
    const bundleProductIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          eq(productVariants.kind, ProductVariantKind.BUNDLE),
        ),
      );
    conditions.push(sql`${products.id} NOT IN (${bundleProductIds})`);
  } else if (query.kind) {
    const kindProductIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          eq(productVariants.kind, query.kind),
        ),
      );
    conditions.push(inArray(products.id, kindProductIds));
  }

  if (query.search) {
    const pattern = `%${escapeLikePattern(query.search)}%`;
    const matchingProductIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          or(
            ilike(productVariants.sku, pattern),
            ilike(productVariants.ean, pattern),
            ilike(productVariants.name, pattern),
          ),
        ),
      );

    const searchCond = or(
      ilike(products.name, pattern),
      inArray(products.id, matchingProductIds),
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  if (query.integrationId) {
    const integrationProductIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .innerJoin(
        productListings,
        and(
          eq(productListings.variantId, productVariants.id),
          eq(productListings.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          eq(productListings.integrationId, query.integrationId),
        ),
      );
    conditions.push(inArray(products.id, integrationProductIds));
  }

  const effectiveStockStatus =
    query.stockStatus ??
    (query.hasLowStock ? ProductStockStatus.LOW_STOCK : undefined);

  if (effectiveStockStatus) {
    const bundleSellableSql = sql`COALESCE((
      SELECT MIN(
        FLOOR(
          GREATEST(0, COALESCE(comp_il.on_hand - comp_il.reserved, 0))
          / pbc.quantity
        )
      )
      FROM product_bundle_components pbc
      INNER JOIN product_variants comp_v
        ON comp_v.account_id = pbc.account_id
        AND comp_v.id = pbc.component_variant_id
        AND comp_v.deleted_at IS NULL
      LEFT JOIN inventory_levels comp_il
        ON comp_il.account_id = comp_v.account_id
        AND comp_il.variant_id = comp_v.id
      WHERE pbc.account_id = ${productVariants.accountId}
        AND pbc.bundle_variant_id = ${productVariants.id}
    ), 0)`;

    let standardStockPred: SQL;
    let bundleStockPred: SQL;

    if (effectiveStockStatus === ProductStockStatus.IN_STOCK) {
      standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved}) > 0`;
      bundleStockPred = sql`${bundleSellableSql} > 0`;
    } else if (effectiveStockStatus === ProductStockStatus.LOW_STOCK) {
      standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved}) <= 0`;
      bundleStockPred = sql`${bundleSellableSql} <= 0`;
    } else if (effectiveStockStatus === ProductStockStatus.BELOW_MIN_ALERT) {
      standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND ${inventoryLevels.minStockAlert} IS NOT NULL AND GREATEST(0, ${inventoryLevels.onHand} - ${inventoryLevels.reserved}) < ${inventoryLevels.minStockAlert}`;
      bundleStockPred = sql`FALSE`;
    } else if (effectiveStockStatus === ProductStockStatus.PLANNED_INCOMING) {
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
      standardStockPred = inArray(productVariants.id, plannedVariantIds);
      bundleStockPred = sql`FALSE`;
    } else {
      standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved}) <= 0`;
      bundleStockPred = sql`${bundleSellableSql} <= 0`;
    }

    const kindStockPred = or(
      and(
        eq(productVariants.kind, ProductVariantKind.STANDARD),
        standardStockPred,
      ),
      and(eq(productVariants.kind, ProductVariantKind.BUNDLE), bundleStockPred),
    );

    const stockProductIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .leftJoin(
        inventoryLevels,
        and(
          eq(inventoryLevels.variantId, productVariants.id),
          eq(inventoryLevels.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          kindStockPred,
        ),
      );
    conditions.push(inArray(products.id, stockProductIds));
  }

  const effectiveExpiryFilter =
    query.expiryStatus ??
    (query.nearExpiryOnly ? ProductExpiryFilter.NEAR_EXPIRY : undefined);

  if (effectiveExpiryFilter === ProductExpiryFilter.NEAR_EXPIRY) {
    const matchingIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .innerJoin(
        inventoryLots,
        and(
          eq(inventoryLots.variantId, productVariants.id),
          eq(inventoryLots.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
          sql`${inventoryLots.expiresAt} <= ${NEAR_EXPIRY_CUTOFF_SQL}`,
        ),
      );
    conditions.push(inArray(products.id, matchingIds));
  } else if (effectiveExpiryFilter === ProductExpiryFilter.EXPIRED) {
    const matchingIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .innerJoin(
        inventoryLots,
        and(
          eq(inventoryLots.variantId, productVariants.id),
          eq(inventoryLots.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
          sql`${inventoryLots.expiresAt} < ${EXPIRED_CUTOFF_SQL}`,
        ),
      );
    conditions.push(inArray(products.id, matchingIds));
  } else if (effectiveExpiryFilter === ProductExpiryFilter.WITH_EXPIRY) {
    const matchingIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .innerJoin(
        inventoryLots,
        and(
          eq(inventoryLots.variantId, productVariants.id),
          eq(inventoryLots.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
        ),
      );
    conditions.push(inArray(products.id, matchingIds));
  } else if (effectiveExpiryFilter === ProductExpiryFilter.NO_EXPIRY) {
    const withExpiryIds = db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .innerJoin(
        inventoryLots,
        and(
          eq(inventoryLots.variantId, productVariants.id),
          eq(inventoryLots.accountId, productVariants.accountId),
        ),
      )
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          gt(inventoryLots.remainingQuantity, 0),
          isNotNull(inventoryLots.expiresAt),
        ),
      );
    conditions.push(sql`${products.id} NOT IN (${withExpiryIds})`);
  }

  const baseConditions = [...conditions];

  if (query.cursor) {
    const decoded = decodeOrdersCursor(query.cursor);
    const cursorCond = or(
      lt(products.createdAt, decoded.createdAt),
      and(
        eq(products.createdAt, decoded.createdAt),
        lt(products.id, decoded.id),
      ),
    );
    if (cursorCond) {
      conditions.push(cursorCond);
    }
  }

  const [rows, totalCountRow] = await Promise.all([
    db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(desc(products.createdAt), desc(products.id))
      .limit(limit + 1),
    !query.cursor
      ? db
          .select({ count: sql<number>`COUNT(*)::integer` })
          .from(products)
          .where(and(...baseConditions))
          .then((res) => res[0]?.count ?? 0)
      : Promise.resolve(undefined),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];

  const data = await hydrateProductSummaries(db, auth.accountId, pageRows);

  const [[summaryRow], [belowMinRow]] = await Promise.all([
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
          sql`GREATEST(0, ${inventoryLevels.onHand} - ${inventoryLevels.reserved}) < ${inventoryLevels.minStockAlert}`,
        ),
      ),
  ]);

  return {
    data,
    pageInfo: {
      nextCursor:
        hasMore && lastRow
          ? encodeOrdersCursor(lastRow.createdAt, lastRow.id)
          : null,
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

export async function getProductDetailOperation(
  db: DbClient,
  auth: AuthContext,
  id: string,
): Promise<ProductDetailResponse> {
  const [productRow] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.accountId, auth.accountId),
        eq(products.id, id),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);

  if (!productRow) {
    throw new NotFoundError(`Product '${id}' not found.`);
  }

  const summaries = await hydrateProductSummaries(db, auth.accountId, [
    productRow,
  ]);
  const product = summaries[0];
  if (!product) {
    throw new NotFoundError(`Product '${id}' not found.`);
  }

  const variantIds = product.variants.map((v) => v.id);
  const listingRows =
    variantIds.length > 0
      ? await db
          .select({
            listing: productListings,
            integrationName: integrations.name,
            integrationProvider: integrations.provider,
            integrationConfig: integrations.config,
            offerName: marketplaceOffers.name,
            offerImageUrl: marketplaceOffers.imageUrl,
            offerPriceGross: marketplaceOffers.priceGross,
            offerCurrency: marketplaceOffers.currency,
            offerPublicationStatus: marketplaceOffers.publicationStatus,
            offerAvailableStock: marketplaceOffers.availableStock,
            offerEan: marketplaceOffers.ean,
          })
          .from(productListings)
          .innerJoin(
            integrations,
            and(
              eq(integrations.id, productListings.integrationId),
              eq(integrations.accountId, productListings.accountId),
            ),
          )
          .leftJoin(
            marketplaceOffers,
            and(
              eq(marketplaceOffers.accountId, productListings.accountId),
              eq(
                marketplaceOffers.integrationId,
                productListings.integrationId,
              ),
              eq(
                marketplaceOffers.externalOfferId,
                productListings.externalOfferId,
              ),
            ),
          )
          .where(
            and(
              eq(productListings.accountId, auth.accountId),
              inArray(productListings.variantId, variantIds),
            ),
          )
          .orderBy(asc(productListings.createdAt))
      : [];

  return {
    product,
    listings: listingRows.map((row) =>
      toProductListingDto(
        row.listing,
        {
          name: row.integrationName,
          provider: row.integrationProvider,
          config: row.integrationConfig,
        },
        row.offerName !== null
          ? {
              name: row.offerName,
              imageUrl: row.offerImageUrl,
              priceGross: row.offerPriceGross ?? "0.00",
              currency: row.offerCurrency ?? "PLN",
              publicationStatus: row.offerPublicationStatus ?? "ACTIVE",
              availableStock: row.offerAvailableStock ?? 0,
              ean: row.offerEan,
            }
          : null,
      ),
    ),
  };
}
