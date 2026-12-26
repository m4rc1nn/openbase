import {
  extractOrderItemImageUrl,
  extractOrderItemOfferId,
  type CreateOrderRequest,
} from "@openbase/contracts";
import {
  and,
  eq,
  inArray,
  isNull,
  marketplaceOffers,
  productBundleComponents,
  productListings,
  products,
  productVariants,
} from "@openbase/database";
import type { DbTransaction } from "./types";

export function parseOptionalDispatchDeadline(
  value: string | undefined,
): Date | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms);
}

export interface OrderCatalogResolvers {
  readonly resolveItemPurchaseCost: (item: {
    sku: string;
    ean?: string | null;
    metadata?: Record<string, unknown>;
  }) => {
    unitPurchasePriceGross: string | null;
    unitPurchasePriceCurrency: string | null;
  };
  readonly resolveItemImageUrl: (item: {
    sku: string;
    metadata?: Record<string, unknown>;
  }) => string | null;
}

export async function loadOrderCatalogResolversInTx(
  tx: DbTransaction,
  accountId: string | undefined,
  integrationId: string | undefined,
  pageOrders: readonly CreateOrderRequest[],
): Promise<OrderCatalogResolvers> {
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

  return {
    resolveItemPurchaseCost: (item) => {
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
    },
    resolveItemImageUrl: (item) => {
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
    },
  };
}
