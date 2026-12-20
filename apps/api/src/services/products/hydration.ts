import {
  and,
  asc,
  eq,
  getBundleComponentsMapInTx,
  gt,
  inArray,
  integrations,
  inventoryLevels,
  inventoryLots,
  isNotNull,
  isNull,
  productBundleComponents,
  productListings,
  products,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
  type RawBundleComponentRow,
} from "@openbase/database";
import {
  computeBundleSellableStock,
  computeSellableStock,
  computeUnreservedStock,
  isValidIsoCalendarDate,
  ProductStatus,
  ProductVariantKind,
  validateAndNormalizeVariantAttributes,
  type BundleComponentSummary,
  type BundleStockBottleneck,
  type ProductLinkedIntegrationSummary,
  type ProductListing,
  type ProductSummary,
  type ProductVariant,
  type VariantBundleUsage,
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

  const bundleVariantIds = variantRows
    .filter((v) => v.kind === ProductVariantKind.BUNDLE)
    .map((v) => v.id);
  const standardVariantIds = variantRows
    .filter((v) => v.kind === ProductVariantKind.STANDARD)
    .map((v) => v.id);

  const bundleComponentsMap =
    bundleVariantIds.length > 0
      ? await getBundleComponentsMapInTx(dbOrTx, accountId, bundleVariantIds)
      : new Map<string, RawBundleComponentRow[]>();

  const componentVariantIds = Array.from(
    new Set(
      Array.from(bundleComponentsMap.values()).flatMap((rows) =>
        rows.map((r) => r.componentVariantId),
      ),
    ),
  );

  const componentLevels =
    componentVariantIds.length > 0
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
              inArray(inventoryLevels.variantId, componentVariantIds),
            ),
          )
      : [];

  const componentSellableMap = new Map<string, number>();
  for (const lvl of componentLevels) {
    const prev = componentSellableMap.get(lvl.variantId) ?? 0;
    componentSellableMap.set(
      lvl.variantId,
      prev + computeSellableStock(lvl.onHand, lvl.reserved, lvl.safetyStock),
    );
  }

  const usedInBundlesMap = new Map<string, VariantBundleUsage[]>();
  const usedInBundlesSeen = new Map<string, Set<string>>();
  if (standardVariantIds.length > 0) {
    const usageRows = await dbOrTx
      .select({
        componentVariantId: productBundleComponents.componentVariantId,
        bundleProductId: products.id,
        bundleVariantId: productVariants.id,
        bundleProductName: products.name,
        bundleSku: productVariants.sku,
        bundleImageUrl: productVariants.imageUrl,
        bundleProductImageUrl: products.imageUrl,
        bundleStatus: products.status,
        quantity: productBundleComponents.quantity,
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
      .innerJoin(
        products,
        and(
          eq(products.accountId, productVariants.accountId),
          eq(products.id, productVariants.productId),
          isNull(products.deletedAt),
        ),
      )
      .where(
        and(
          eq(productBundleComponents.accountId, accountId),
          inArray(
            productBundleComponents.componentVariantId,
            standardVariantIds,
          ),
        ),
      )
      .orderBy(asc(products.name), asc(productVariants.sku));

    for (const row of usageRows) {
      let seen = usedInBundlesSeen.get(row.componentVariantId);
      if (!seen) {
        seen = new Set();
        usedInBundlesSeen.set(row.componentVariantId, seen);
      }
      if (seen.has(row.bundleVariantId)) {
        continue;
      }
      seen.add(row.bundleVariantId);

      const list = usedInBundlesMap.get(row.componentVariantId) ?? [];
      list.push({
        productId: row.bundleProductId,
        variantId: row.bundleVariantId,
        productName: row.bundleProductName,
        sku: row.bundleSku,
        imageUrl: row.bundleImageUrl ?? row.bundleProductImageUrl ?? null,
        status: toProductStatus(row.bundleStatus),
        quantity: row.quantity,
      });
      usedInBundlesMap.set(row.componentVariantId, list);
    }

    const referencedBundleVariantIds = Array.from(
      new Set(
        Array.from(usedInBundlesMap.values()).flatMap((list) =>
          list.map((entry) => entry.variantId),
        ),
      ),
    );
    if (referencedBundleVariantIds.length > 0) {
      const refComponentsMap = await getBundleComponentsMapInTx(
        dbOrTx,
        accountId,
        referencedBundleVariantIds,
      );
      for (const [componentId, list] of usedInBundlesMap.entries()) {
        usedInBundlesMap.set(
          componentId,
          list.map((entry) => {
            const rows = refComponentsMap.get(entry.variantId) ?? [];
            const componentImageUrls: string[] = [];
            for (const comp of rows) {
              const url = comp.imageUrl ?? comp.productImageUrl;
              if (url && componentImageUrls.length < 4) {
                componentImageUrls.push(url);
              }
            }
            return {
              ...entry,
              componentImageUrls,
            };
          }),
        );
      }
    }
  }

  const variantsByProduct = new Map<string, ProductVariant[]>();
  for (const v of variantRows) {
    const isBundle = v.kind === ProductVariantKind.BUNDLE;
    const expiry = expiryMap.get(v.id);

    let totalOnHand: number;
    let totalReserved: number;
    let totalUnreserved: number;
    let totalSellable: number;
    let bundleComponents: BundleComponentSummary[] | undefined;
    let bundleBottleneck: BundleStockBottleneck | null | undefined;
    let usedInBundlesCount: number | undefined;
    let usedInBundles: VariantBundleUsage[] | undefined;

    if (isBundle) {
      const rawComponents = bundleComponentsMap.get(v.id) ?? [];
      const calcInputs = rawComponents.map((row) => ({
        row,
        componentVariantId: row.componentVariantId,
        quantity: row.quantity,
        sellableStock: componentSellableMap.get(row.componentVariantId) ?? 0,
      }));
      const calc = computeBundleSellableStock(calcInputs);
      bundleComponents = calcInputs.map((item) => {
        const safeStock = Math.max(0, Math.floor(item.sellableStock));
        return {
          componentVariantId: item.row.componentVariantId,
          productId: item.row.productId,
          productName: item.row.productName,
          variantName: item.row.variantName,
          sku: item.row.sku,
          ean: item.row.ean,
          imageUrl: item.row.imageUrl ?? item.row.productImageUrl,
          quantity: item.row.quantity,
          sellableStock: item.sellableStock,
          availableSets: Math.floor(safeStock / item.row.quantity),
          weightGrams: item.row.weightGrams,
          purchasePriceGross: item.row.purchasePriceGross,
          currency: item.row.currency,
          isBottleneck:
            calc.bottleneck?.componentVariantId === item.row.componentVariantId,
        };
      });
      bundleBottleneck = calc.bottleneck
        ? {
            componentVariantId: calc.bottleneck.row.componentVariantId,
            productId: calc.bottleneck.row.productId,
            productName: calc.bottleneck.row.productName,
            variantName: calc.bottleneck.row.variantName,
            sku: calc.bottleneck.row.sku,
            requiredQuantity: calc.bottleneck.row.quantity,
            sellableStock: calc.bottleneck.sellableStock,
            availableSets: calc.sellable,
          }
        : null;
      totalOnHand = calc.sellable;
      totalReserved = 0;
      totalUnreserved = calc.sellable;
      totalSellable = calc.sellable;
    } else {
      const totals = totalsMap.get(v.id) ?? {
        onHand: 0,
        reserved: 0,
        unreserved: 0,
        sellable: 0,
      };
      totalOnHand = totals.onHand;
      totalReserved = totals.reserved;
      totalUnreserved = totals.unreserved;
      totalSellable = totals.sellable;
      if (v.kind === ProductVariantKind.STANDARD) {
        usedInBundles = usedInBundlesMap.get(v.id) ?? [];
        usedInBundlesCount = usedInBundles.length;
      }
    }

    const dto: ProductVariant = {
      id: v.id,
      accountId: v.accountId,
      productId: v.productId,
      kind: isBundle ? ProductVariantKind.BUNDLE : ProductVariantKind.STANDARD,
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
      totalOnHand,
      totalReserved,
      totalUnreserved,
      totalSellable,
      ...(isBundle ? { bundleComponents, bundleBottleneck } : {}),
      ...(usedInBundlesCount !== undefined ? { usedInBundlesCount } : {}),
      ...(usedInBundles !== undefined ? { usedInBundles } : {}),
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
