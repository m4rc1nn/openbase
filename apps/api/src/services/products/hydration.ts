import {
  and,
  asc,
  deliveries,
  deliveryItems,
  eq,
  getBundleComponentsMapInTx,
  gt,
  inArray,
  integrations,
  inventoryLevels,
  inventoryLots,
  inventoryReservations,
  isNotNull,
  isNull,
  orders,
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
  DeliveryStatus,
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
  type VariantAttributes,
  type VariantBundleUsage,
} from "@openbase/contracts";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";
import { resolveMarketplaceOfferUrl } from "../marketplace-offers.service";

export function normalizeVariantAttributesOrThrow(
  attributes: Record<string, unknown> | undefined,
): VariantAttributes {
  if (!attributes) {
    return {};
  }
  const result = validateAndNormalizeVariantAttributes(attributes);
  if (!result.ok) {
    throw new UnprocessableEntityError(result.message);
  }
  return result.value;
}

const PRODUCT_STATUS_MAP: Readonly<
  Record<(typeof products.$inferSelect)["status"], ProductStatus>
> = {
  ACTIVE: ProductStatus.ACTIVE,
  ARCHIVED: ProductStatus.ARCHIVED,
};

export function toProductStatus(
  status: (typeof products.$inferSelect)["status"],
): ProductStatus {
  return PRODUCT_STATUS_MAP[status];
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
export const EXPIRED_CUTOFF_SQL = sql`CURRENT_DATE`;

export interface VariantOperationalMetrics {
  readonly plannedIncomingQuantity: number;
  readonly plannedDeliveriesCount: number;
  readonly nextPlannedAt: string | null;
  readonly sold7d: number;
  readonly sold30d: number;
  readonly lastSoldAt: string | null;
}

export async function loadVariantOperationalMetrics(
  dbOrTx: Pick<DbClient, "select">,
  accountId: string,
  variantIds: readonly string[],
): Promise<Map<string, VariantOperationalMetrics>> {
  const result = new Map<string, VariantOperationalMetrics>();
  if (variantIds.length === 0) {
    return result;
  }

  const [plannedRows, salesRows] = await Promise.all([
    dbOrTx
      .select({
        variantId: deliveryItems.variantId,
        plannedQty: sql<number>`COALESCE(SUM(${deliveryItems.quantity}), 0)::integer`,
        deliveriesCount: sql<number>`COUNT(DISTINCT ${deliveries.id})::integer`,
        nextPlannedAt: sql<
          string | null
        >`MIN(COALESCE(${deliveries.plannedAt}, ${deliveries.createdAt}))::text`,
      })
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
          eq(deliveryItems.accountId, accountId),
          inArray(deliveryItems.variantId, [...variantIds]),
          eq(deliveries.status, DeliveryStatus.DRAFT),
          isNull(deliveries.deletedAt),
        ),
      )
      .groupBy(deliveryItems.variantId),
    dbOrTx
      .select({
        variantId: inventoryReservations.variantId,
        sold7d: sql<number>`COALESCE(SUM(CASE WHEN COALESCE(${orders.externalCreatedAt}, ${orders.createdAt}) >= NOW() - INTERVAL '7 days' THEN ${inventoryReservations.quantity} ELSE 0 END), 0)::integer`,
        sold30d: sql<number>`COALESCE(SUM(${inventoryReservations.quantity}), 0)::integer`,
        lastSoldAt: sql<
          string | null
        >`MAX(COALESCE(${orders.externalCreatedAt}, ${orders.createdAt}))::text`,
      })
      .from(inventoryReservations)
      .innerJoin(
        orders,
        and(
          eq(orders.accountId, inventoryReservations.accountId),
          eq(orders.id, inventoryReservations.orderId),
        ),
      )
      .where(
        and(
          eq(inventoryReservations.accountId, accountId),
          inArray(inventoryReservations.variantId, [...variantIds]),
          inArray(inventoryReservations.status, ["ACTIVE", "FULFILLED"]),
          inArray(orders.status, ["PAID", "PACKED", "DISPATCHED", "DELIVERED"]),
          isNull(orders.deletedAt),
          sql`COALESCE(${orders.externalCreatedAt}, ${orders.createdAt}) >= NOW() - INTERVAL '30 days'`,
        ),
      )
      .groupBy(inventoryReservations.variantId),
  ]);

  const normalizeIso = (raw: string | null): string | null => {
    if (!raw) return null;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  };

  for (const row of plannedRows) {
    result.set(row.variantId, {
      plannedIncomingQuantity: Number(row.plannedQty ?? 0),
      plannedDeliveriesCount: Number(row.deliveriesCount ?? 0),
      nextPlannedAt: normalizeIso(row.nextPlannedAt),
      sold7d: 0,
      sold30d: 0,
      lastSoldAt: null,
    });
  }

  for (const row of salesRows) {
    const prev = result.get(row.variantId);
    result.set(row.variantId, {
      plannedIncomingQuantity: prev?.plannedIncomingQuantity ?? 0,
      plannedDeliveriesCount: prev?.plannedDeliveriesCount ?? 0,
      nextPlannedAt: prev?.nextPlannedAt ?? null,
      sold7d: Number(row.sold7d ?? 0),
      sold30d: Number(row.sold30d ?? 0),
      lastSoldAt: normalizeIso(row.lastSoldAt),
    });
  }

  return result;
}

export function computeDaysOfStockLeft(
  sellable: number,
  sold30d: number,
): number | null {
  if (sold30d <= 0) {
    return null;
  }
  if (sellable <= 0) {
    return 0;
  }
  return Math.floor(sellable / (sold30d / 30));
}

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

  const [levels, operationalMetricsMap] =
    variantIds.length > 0
      ? await Promise.all([
          dbOrTx
            .select({
              variantId: inventoryLevels.variantId,
              onHand: inventoryLevels.onHand,
              reserved: inventoryLevels.reserved,
              safetyStock: inventoryLevels.safetyStock,
              minStockAlert: inventoryLevels.minStockAlert,
            })
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.accountId, accountId),
                inArray(inventoryLevels.variantId, variantIds),
              ),
            ),
          loadVariantOperationalMetrics(dbOrTx, accountId, variantIds),
        ])
      : [[], new Map<string, VariantOperationalMetrics>()];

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
      safetyStock: number;
      minStockAlert: number | null;
    }
  >();

  for (const lvl of levels) {
    const cur = totalsMap.get(lvl.variantId) ?? {
      onHand: 0,
      reserved: 0,
      unreserved: 0,
      sellable: 0,
      safetyStock: 0,
      minStockAlert: null,
    };
    cur.onHand += lvl.onHand;
    cur.reserved += lvl.reserved;
    cur.unreserved += computeUnreservedStock(lvl.onHand, lvl.reserved);
    cur.sellable += computeSellableStock(
      lvl.onHand,
      lvl.reserved,
      lvl.safetyStock,
    );
    cur.safetyStock += lvl.safetyStock;
    if (lvl.minStockAlert !== null && lvl.minStockAlert !== undefined) {
      cur.minStockAlert = lvl.minStockAlert;
    }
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
    let usedInBundlesCount = 0;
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

    const standardTotals = totalsMap.get(v.id);
    const metrics = operationalMetricsMap.get(v.id);
    const sold7d = metrics?.sold7d ?? 0;
    const sold30d = metrics?.sold30d ?? 0;
    const safetyStock = isBundle ? 0 : (standardTotals?.safetyStock ?? 0);
    const minStockAlert = isBundle
      ? null
      : (standardTotals?.minStockAlert ?? null);
    const isBelowMinStock =
      !isBundle && minStockAlert !== null && totalSellable < minStockAlert;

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
      safetyStock,
      minStockAlert,
      isBelowMinStock,
      plannedIncomingQuantity: metrics?.plannedIncomingQuantity ?? 0,
      plannedDeliveriesCount: metrics?.plannedDeliveriesCount ?? 0,
      nextPlannedAt: metrics?.nextPlannedAt ?? null,
      sold7d,
      sold30d,
      daysOfStockLeft: computeDaysOfStockLeft(totalSellable, sold30d),
      lastSoldAt: metrics?.lastSoldAt ?? null,
      ...(isBundle ? { bundleComponents, bundleBottleneck } : {}),
      usedInBundlesCount,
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
