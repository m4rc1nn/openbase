import {
  and,
  asc,
  eq,
  gt,
  inArray,
  integrations,
  inventoryLevels,
  inventoryLots,
  isNotNull,
  isNull,
  productListings,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
  type products,
} from "@openbase/database";
import {
  computeSellableStock,
  computeUnreservedStock,
  isValidIsoCalendarDate,
  ProductStatus,
  validateAndNormalizeVariantAttributes,
  type ProductLinkedIntegrationSummary,
  type ProductListing,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";
import { resolveMarketplaceOfferUrl } from "../marketplace-offers.service";

export function normalizeVariantAttributesOrThrow(
  attributes: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!attributes) {
    return {};
  }
  const result = validateAndNormalizeVariantAttributes(attributes);
  if (!result.ok) {
    throw new UnprocessableEntityError(result.message);
  }
  return result.value;
}

export function toProductStatus(status: string): ProductStatus {
  return status === ProductStatus.ARCHIVED
    ? ProductStatus.ARCHIVED
    : ProductStatus.ACTIVE;
}

export function toProductListingDto(
  row: typeof productListings.$inferSelect,
  integration?: {
    name: string;
    provider: string;
    config?: Record<string, unknown>;
  },
  offer?: {
    name: string;
    imageUrl: string | null;
    priceGross: string;
    currency: string;
    publicationStatus: string;
    availableStock: number;
    ean: string | null;
  } | null,
): ProductListing {
  return {
    id: row.id,
    accountId: row.accountId,
    variantId: row.variantId,
    integrationId: row.integrationId,
    integrationName: integration?.name,
    integrationProvider: integration?.provider,
    externalOfferId: row.externalOfferId,
    externalSku: row.externalSku,
    offerTitle: offer?.name ?? null,
    offerImageUrl: offer?.imageUrl ?? null,
    offerPriceGross: offer?.priceGross ?? null,
    offerCurrency: offer?.currency ?? null,
    offerPublicationStatus: offer?.publicationStatus ?? null,
    offerAvailableStock: offer?.availableStock ?? null,
    offerExternalUrl: integration
      ? resolveMarketplaceOfferUrl(
          integration.provider,
          integration.config ?? {},
          row.externalOfferId,
        )
      : null,
    offerEan: offer?.ean ?? null,
    syncStockEnabled: row.syncStockEnabled,
    maxPublishedStock: row.maxPublishedStock,
    requestedVersion: row.requestedVersion,
    lastSyncedVersion: row.lastSyncedVersion,
    lastSyncedStock: row.lastSyncedStock,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastSyncError: row.lastSyncError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function validateInitialStockExpiresAtOrThrow(
  initialStock: number | undefined,
  initialStockExpiresAt: string | null | undefined,
): string | null {
  if (initialStockExpiresAt === undefined || initialStockExpiresAt === null) {
    return null;
  }
  if (!isValidIsoCalendarDate(initialStockExpiresAt)) {
    throw new UnprocessableEntityError(
      `Invalid initial stock expiry date '${initialStockExpiresAt}'. Expected YYYY-MM-DD.`,
    );
  }
  if (!initialStock || initialStock <= 0) {
    throw new UnprocessableEntityError(
      "Initial stock expiry date can only be set when initialStock > 0.",
    );
  }
  return initialStockExpiresAt;
}

export const NEAR_EXPIRY_CUTOFF_SQL = sql`(CURRENT_DATE + INTERVAL '2 months')::date`;

export async function hydrateProductSummaries(
  dbOrTx: Pick<DbClient, "select">,
  accountId: string,
  productRows: Array<typeof products.$inferSelect>,
): Promise<ProductSummary[]> {
  if (productRows.length === 0) {
    return [];
  }

  const productIds = productRows.map((p) => p.id);
  const variantRows = await dbOrTx
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        inArray(productVariants.productId, productIds),
        isNull(productVariants.deletedAt),
      ),
    )
    .orderBy(asc(productVariants.createdAt), asc(productVariants.id));

  const variantIds = variantRows.map((v) => v.id);

  const revisions =
    variantIds.length > 0
      ? await dbOrTx
          .select()
          .from(variantInventoryRevisions)
          .where(
            and(
              eq(variantInventoryRevisions.accountId, accountId),
              inArray(variantInventoryRevisions.variantId, variantIds),
            ),
          )
      : [];

  const levels =
    variantIds.length > 0
      ? await dbOrTx
          .select({
            variantId: inventoryLevels.variantId,
            onHand: inventoryLevels.onHand,
            reserved: inventoryLevels.reserved,
            safetyStock: inventoryLevels.safetyStock,
          })
          .from(inventoryLevels)
          .where(
            and(
              eq(inventoryLevels.accountId, accountId),
              inArray(inventoryLevels.variantId, variantIds),
            ),
          )
      : [];

  const expirySummaries =
    variantIds.length > 0
      ? await dbOrTx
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
              eq(inventoryLots.accountId, accountId),
              inArray(inventoryLots.variantId, variantIds),
              gt(inventoryLots.remainingQuantity, 0),
              isNotNull(inventoryLots.expiresAt),
            ),
          )
          .groupBy(inventoryLots.variantId)
      : [];

  const listingIntegrations =
    variantIds.length > 0
      ? await dbOrTx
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
              eq(productListings.accountId, accountId),
              inArray(productListings.variantId, variantIds),
            ),
          )
      : [];

  const revMap = new Map(revisions.map((r) => [r.variantId, r.revision]));
  const listingCountMap = new Map<string, number>();
  const variantProductMap = new Map(
    variantRows.map((v) => [v.id, v.productId]),
  );
  const integrationsByProduct = new Map<
    string,
    Map<string, ProductLinkedIntegrationSummary>
  >();

  for (const row of listingIntegrations) {
    listingCountMap.set(
      row.variantId,
      (listingCountMap.get(row.variantId) ?? 0) + 1,
    );
    const prodId = variantProductMap.get(row.variantId);
    if (prodId) {
      let prodIntMap = integrationsByProduct.get(prodId);
      if (!prodIntMap) {
        prodIntMap = new Map();
        integrationsByProduct.set(prodId, prodIntMap);
      }
      if (!prodIntMap.has(row.integrationId)) {
        prodIntMap.set(row.integrationId, {
          integrationId: row.integrationId,
          name: row.integrationName,
          provider: row.integrationProvider,
        });
      }
    }
  }

  const totalsMap = new Map<
    string,
    {
      onHand: number;
      reserved: number;
      unreserved: number;
      sellable: number;
    }
  >();

  for (const lvl of levels) {
    const cur = totalsMap.get(lvl.variantId) ?? {
      onHand: 0,
      reserved: 0,
      unreserved: 0,
      sellable: 0,
    };
    cur.onHand += lvl.onHand;
    cur.reserved += lvl.reserved;
    cur.unreserved += computeUnreservedStock(lvl.onHand, lvl.reserved);
    cur.sellable += computeSellableStock(
      lvl.onHand,
      lvl.reserved,
      lvl.safetyStock,
    );
    totalsMap.set(lvl.variantId, cur);
  }

  const expiryMap = new Map(
    expirySummaries.map((row) => [
      row.variantId,
      {
        nearestExpiresAt: row.nearestExpiresAt,
        nearExpiryQuantity: Number(row.nearExpiryQuantity ?? 0),
      },
    ]),
  );

  const variantsByProduct = new Map<string, ProductVariant[]>();
  for (const v of variantRows) {
    const totals = totalsMap.get(v.id) ?? {
      onHand: 0,
      reserved: 0,
      unreserved: 0,
      sellable: 0,
    };
    const expiry = expiryMap.get(v.id);
    const dto: ProductVariant = {
      id: v.id,
      accountId: v.accountId,
      productId: v.productId,
      sku: v.sku,
      ean: v.ean,
      name: v.name,
      imageUrl: v.imageUrl,
      priceGross: v.priceGross,
      purchasePriceGross: v.purchasePriceGross,
      currency: v.currency,
      vatRate: v.vatRate,
      weightGrams: v.weightGrams,
      lengthMm: v.lengthMm,
      widthMm: v.widthMm,
      heightMm: v.heightMm,
      attributes: v.attributes,
      aggregateRevision: revMap.get(v.id) ?? 0,
      totalOnHand: totals.onHand,
      totalReserved: totals.reserved,
      totalUnreserved: totals.unreserved,
      totalSellable: totals.sellable,
      nearestExpiresAt: expiry?.nearestExpiresAt ?? null,
      nearExpiryQuantity: expiry?.nearExpiryQuantity ?? 0,
      listingsCount: listingCountMap.get(v.id) ?? 0,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    };
    const arr = variantsByProduct.get(v.productId) ?? [];
    arr.push(dto);
    variantsByProduct.set(v.productId, arr);
  }

  return productRows.map((p) => {
    const linkedMap = integrationsByProduct.get(p.id);
    return {
      id: p.id,
      accountId: p.accountId,
      name: p.name,
      description: p.description,
      category: p.category,
      imageUrl: p.imageUrl,
      status: toProductStatus(p.status),
      metadata: p.metadata,
      variants: variantsByProduct.get(p.id) ?? [],
      linkedIntegrations: linkedMap ? Array.from(linkedMap.values()) : [],
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  });
}
