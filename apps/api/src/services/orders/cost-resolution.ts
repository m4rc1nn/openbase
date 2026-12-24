import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  productBundleComponents,
  products,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type {
  OrderEstimatedMarginSummary,
  OrderItemBundleSnapshot,
  PurchasePriceSource,
} from "@openbase/contracts";

export interface ResolvedVariantCost {
  readonly purchasePriceGross: string;
  readonly currency: string;
}

export interface ReservationVariantCostLink {
  readonly productId: string;
  readonly variantId: string;
  readonly kind: string;
  readonly purchasePriceGross: string | null;
  readonly currency: string;
}

export interface OrderItemCostInput {
  readonly id: string;
  readonly sku: string;
  readonly orderCurrency: string;
  readonly unitPurchasePriceGross: string | null;
  readonly unitPurchasePriceCurrency: string | null;
  readonly bundleSnapshot: OrderItemBundleSnapshot | null;
  readonly reservationVariant?: ReservationVariantCostLink;
}

export interface ResolvedOrderItemCost {
  readonly unitPurchasePriceGross: string | null;
  readonly unitPurchasePriceCurrency: string | null;
  readonly purchasePriceSource: PurchasePriceSource;
}

export interface OrderMarginLineInput {
  readonly quantity: number;
  readonly unitPriceGross: string;
  readonly unitPurchasePriceGross: string | null;
  readonly unitPurchasePriceCurrency: string | null;
  readonly purchasePriceSource: PurchasePriceSource;
}

function toCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim().length === 0) return null;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.round(numeric * 100);
}

/**
 * Batch-rolls up gross purchase cost for BUNDLE variants from their active
 * component definitions. Returns null/absent for a bundle when any component
 * lacks a valid purchase price or when components span multiple currencies.
 */
export async function loadRolledUpBundleCosts(
  db: DbClient,
  accountId: string,
  bundleVariantIds: readonly string[],
): Promise<Map<string, ResolvedVariantCost>> {
  const uniqueIds = Array.from(new Set(bundleVariantIds));
  const result = new Map<string, ResolvedVariantCost>();
  if (uniqueIds.length === 0) {
    return result;
  }

  const rows = await db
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
        eq(productVariants.accountId, productBundleComponents.accountId),
        eq(productVariants.id, productBundleComponents.componentVariantId),
        isNull(productVariants.deletedAt),
      ),
    )
    .where(
      and(
        eq(productBundleComponents.accountId, accountId),
        inArray(productBundleComponents.bundleVariantId, uniqueIds),
      ),
    );

  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const existing = grouped.get(row.bundleVariantId) ?? [];
    existing.push(row);
    grouped.set(row.bundleVariantId, existing);
  }

  for (const [bundleVariantId, components] of grouped.entries()) {
    if (components.length === 0) continue;
    let totalCents = 0;
    let sharedCurrency: string | null = null;
    let valid = true;

    for (const component of components) {
      const unitCents = toCents(component.purchasePriceGross);
      if (unitCents === null || unitCents < 0 || component.quantity < 1) {
        valid = false;
        break;
      }
      const currency = component.currency.toUpperCase();
      if (sharedCurrency === null) {
        sharedCurrency = currency;
      } else if (sharedCurrency !== currency) {
        valid = false;
        break;
      }
      totalCents += unitCents * component.quantity;
    }

    if (valid && sharedCurrency !== null) {
      result.set(bundleVariantId, {
        purchasePriceGross: (totalCents / 100).toFixed(2),
        currency: sharedCurrency,
      });
    }
  }

  return result;
}

function rollupFromSnapshotComponents(
  snapshot: OrderItemBundleSnapshot,
  variantCostById: ReadonlyMap<
    string,
    { readonly purchasePriceGross: string | null; readonly currency: string }
  >,
): ResolvedVariantCost | null {
  if (snapshot.components.length === 0) return null;
  let totalCents = 0;
  let sharedCurrency: string | null = null;

  for (const component of snapshot.components) {
    const variant = variantCostById.get(component.variantId);
    if (!variant) return null;
    const unitCents = toCents(variant.purchasePriceGross);
    if (unitCents === null || unitCents < 0 || component.quantityPerSet < 1) {
      return null;
    }
    const currency = variant.currency.toUpperCase();
    if (sharedCurrency === null) {
      sharedCurrency = currency;
    } else if (sharedCurrency !== currency) {
      return null;
    }
    totalCents += unitCents * component.quantityPerSet;
  }

  if (sharedCurrency === null) return null;
  return {
    purchasePriceGross: (totalCents / 100).toFixed(2),
    currency: sharedCurrency,
  };
}

/**
 * Resolves unit purchase costs in batch using strict priority:
 * 1. SNAPSHOT (order_items.unit_purchase_price_gross)
 * 2. inventory_reservations linked variant (or rolled-up BUNDLE components)
 * 3. bundleSnapshot (active bundle recipe rollup, then snapshot components)
 * 4. Unique active SKU-matched product variant (or rolled-up BUNDLE components)
 */
export async function resolveOrderItemCosts(
  db: DbClient,
  accountId: string,
  items: readonly OrderItemCostInput[],
): Promise<Map<string, ResolvedOrderItemCost>> {
  const resolved = new Map<string, ResolvedOrderItemCost>();
  const skusToLookup = new Set<string>();
  const bundleIdsToRollup = new Set<string>();
  const snapshotComponentIds = new Set<string>();

  for (const item of items) {
    if (item.unitPurchasePriceGross !== null) {
      resolved.set(item.id, {
        unitPurchasePriceGross: item.unitPurchasePriceGross,
        unitPurchasePriceCurrency:
          item.unitPurchasePriceCurrency ?? item.orderCurrency,
        purchasePriceSource: "SNAPSHOT",
      });
      continue;
    }

    if (item.bundleSnapshot) {
      for (const component of item.bundleSnapshot.components) {
        snapshotComponentIds.add(component.variantId);
      }
      continue;
    }

    if (item.reservationVariant) {
      if (item.reservationVariant.kind === "BUNDLE") {
        bundleIdsToRollup.add(item.reservationVariant.variantId);
      } else if (item.reservationVariant.purchasePriceGross !== null) {
        resolved.set(item.id, {
          unitPurchasePriceGross: item.reservationVariant.purchasePriceGross,
          unitPurchasePriceCurrency: item.reservationVariant.currency,
          purchasePriceSource: "VARIANT_FALLBACK",
        });
        continue;
      }
    }

    const trimmedSku = item.sku.trim();
    if (!item.reservationVariant && trimmedSku.length > 0) {
      skusToLookup.add(trimmedSku);
    }
  }

  const skuMatches = new Map<
    string,
    Array<{
      readonly id: string;
      readonly kind: string;
      readonly purchasePriceGross: string | null;
      readonly currency: string;
    }>
  >();

  if (skusToLookup.size > 0) {
    const skuRows = await db
      .select({
        id: productVariants.id,
        sku: productVariants.sku,
        kind: productVariants.kind,
        purchasePriceGross: productVariants.purchasePriceGross,
        currency: productVariants.currency,
      })
      .from(productVariants)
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
          eq(productVariants.accountId, accountId),
          inArray(productVariants.sku, Array.from(skusToLookup)),
          isNull(productVariants.deletedAt),
        ),
      );

    for (const row of skuRows) {
      const list = skuMatches.get(row.sku) ?? [];
      list.push(row);
      skuMatches.set(row.sku, list);
      if (row.kind === "BUNDLE") {
        bundleIdsToRollup.add(row.id);
      }
    }
  }

  const [bundleCosts, snapshotVariantRows] = await Promise.all([
    bundleIdsToRollup.size > 0
      ? loadRolledUpBundleCosts(db, accountId, Array.from(bundleIdsToRollup))
      : Promise.resolve(new Map<string, ResolvedVariantCost>()),
    snapshotComponentIds.size > 0
      ? db
          .select({
            id: productVariants.id,
            purchasePriceGross: productVariants.purchasePriceGross,
            currency: productVariants.currency,
          })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, accountId),
              inArray(productVariants.id, Array.from(snapshotComponentIds)),
              isNull(productVariants.deletedAt),
            ),
          )
      : Promise.resolve([]),
  ]);

  const snapshotVariantCostById = new Map(
    snapshotVariantRows.map((row) => [
      row.id,
      { purchasePriceGross: row.purchasePriceGross, currency: row.currency },
    ]),
  );

  for (const item of items) {
    if (resolved.has(item.id)) continue;

    if (item.bundleSnapshot) {
      const rolled = rollupFromSnapshotComponents(
        item.bundleSnapshot,
        snapshotVariantCostById,
      );
      resolved.set(
        item.id,
        rolled
          ? {
              unitPurchasePriceGross: rolled.purchasePriceGross,
              unitPurchasePriceCurrency: rolled.currency,
              purchasePriceSource: "VARIANT_FALLBACK",
            }
          : {
              unitPurchasePriceGross: null,
              unitPurchasePriceCurrency: null,
              purchasePriceSource: null,
            },
      );
      continue;
    }

    if (item.reservationVariant?.kind === "BUNDLE") {
      const rolled = bundleCosts.get(item.reservationVariant.variantId);
      if (rolled) {
        resolved.set(item.id, {
          unitPurchasePriceGross: rolled.purchasePriceGross,
          unitPurchasePriceCurrency: rolled.currency,
          purchasePriceSource: "VARIANT_FALLBACK",
        });
        continue;
      }
    }

    const trimmedSku = item.sku.trim();
    if (!item.reservationVariant && trimmedSku.length > 0) {
      const matches = skuMatches.get(trimmedSku) ?? [];
      if (matches.length === 1) {
        const match = matches[0];
        if (match) {
          if (match.kind === "BUNDLE") {
            const rolled = bundleCosts.get(match.id);
            if (rolled) {
              resolved.set(item.id, {
                unitPurchasePriceGross: rolled.purchasePriceGross,
                unitPurchasePriceCurrency: rolled.currency,
                purchasePriceSource: "VARIANT_FALLBACK",
              });
              continue;
            }
          } else if (match.purchasePriceGross !== null) {
            resolved.set(item.id, {
              unitPurchasePriceGross: match.purchasePriceGross,
              unitPurchasePriceCurrency: match.currency,
              purchasePriceSource: "VARIANT_FALLBACK",
            });
            continue;
          }
        }
      }
    }

    resolved.set(item.id, {
      unitPurchasePriceGross: null,
      unitPurchasePriceCurrency: null,
      purchasePriceSource: null,
    });
  }

  return resolved;
}

/**
 * Computes order-level estimated margin summary using integer cents and strict
 * currency matching. Mirrors apps/web/src/features/orders/order-margin.ts.
 */
export function computeOrderEstimatedMarginSummary(
  items: readonly OrderMarginLineInput[],
  orderCurrency: string,
): OrderEstimatedMarginSummary {
  const totalItemCount = items.length;
  let coveredItemCount = 0;
  let coveredRevenueCents = 0;
  let coveredCostCents = 0;
  let hasFallback = false;

  for (const item of items) {
    const unitPriceCents = toCents(item.unitPriceGross);
    const unitCostCents = toCents(item.unitPurchasePriceGross);
    const costCurrency = item.unitPurchasePriceCurrency ?? null;

    if (
      unitCostCents !== null &&
      costCurrency !== null &&
      costCurrency !== orderCurrency
    ) {
      continue;
    }

    if (
      unitPriceCents === null ||
      unitCostCents === null ||
      unitCostCents < 0
    ) {
      continue;
    }

    coveredItemCount += 1;
    coveredRevenueCents += unitPriceCents * item.quantity;
    coveredCostCents += unitCostCents * item.quantity;
    if (item.purchasePriceSource === "VARIANT_FALLBACK") {
      hasFallback = true;
    }
  }

  if (coveredItemCount === 0) {
    return {
      status: "UNAVAILABLE",
      coveredItemCount: 0,
      totalItemCount,
      coveredRevenue: 0,
      coveredCost: 0,
      estimatedProfit: 0,
      marginPercent: null,
      isLossOrZero: false,
    };
  }

  const profitCents = coveredRevenueCents - coveredCostCents;
  const marginPercent =
    coveredRevenueCents > 0 ? (profitCents / coveredRevenueCents) * 100 : null;
  const status =
    coveredItemCount < totalItemCount
      ? "PARTIAL"
      : hasFallback
        ? "ESTIMATED"
        : "COMPLETE";

  return {
    status,
    coveredItemCount,
    totalItemCount,
    coveredRevenue: coveredRevenueCents / 100,
    coveredCost: coveredCostCents / 100,
    estimatedProfit: profitCents / 100,
    marginPercent,
    isLossOrZero: profitCents <= 0,
  };
}
