import type {
  OrderEstimatedMarginStatus,
  OrderLineItemResponse,
} from "@openbase/contracts";

export type OrderMarginStatus = OrderEstimatedMarginStatus;

export interface OrderEstimatedMargin {
  readonly status: OrderMarginStatus;
  readonly coveredItemCount: number;
  readonly totalItemCount: number;
  readonly coveredRevenue: number;
  readonly coveredCost: number;
  readonly estimatedProfit: number;
  readonly marginPercent: number | null;
  readonly hasFallback: boolean;
  readonly hasCurrencyMismatch: boolean;
  readonly isLossOrZero: boolean;
}

function toCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim().length === 0) return null;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.round(numeric * 100);
}

/**
 * Computes estimated product margin for an order's line items.
 * - Uses item-level revenue (`unitPriceGross * quantity`, which already reflects item-level discounts).
 * - Matches purchase cost only when `unitPurchasePriceCurrency === orderCurrency`.
 * - Distinguishes COMPLETE (all SNAPSHOT), ESTIMATED (all covered, >=1 VARIANT_FALLBACK),
 *   PARTIAL (only some items have matching-currency cost), and UNAVAILABLE (0 covered).
 * - Excludes shipping and marketplace fees.
 */
export function computeOrderEstimatedMargin(
  items: readonly Pick<
    OrderLineItemResponse,
    | "quantity"
    | "unitPriceGross"
    | "unitPurchasePriceGross"
    | "unitPurchasePriceCurrency"
    | "purchasePriceSource"
  >[],
  orderCurrency: string,
): OrderEstimatedMargin {
  const totalItemCount = items.length;
  let coveredItemCount = 0;
  let coveredRevenueCents = 0;
  let coveredCostCents = 0;
  let hasFallback = false;
  let hasCurrencyMismatch = false;

  for (const item of items) {
    const unitPriceCents = toCents(item.unitPriceGross);
    const unitCostCents = toCents(item.unitPurchasePriceGross);
    const costCurrency = item.unitPurchasePriceCurrency ?? null;

    if (
      unitCostCents !== null &&
      costCurrency !== null &&
      costCurrency !== orderCurrency
    ) {
      hasCurrencyMismatch = true;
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
      hasFallback: false,
      hasCurrencyMismatch,
      isLossOrZero: false,
    };
  }

  const profitCents = coveredRevenueCents - coveredCostCents;
  const marginPercent =
    coveredRevenueCents > 0 ? (profitCents / coveredRevenueCents) * 100 : null;

  const status: OrderMarginStatus =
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
    hasFallback,
    hasCurrencyMismatch,
    isLossOrZero: profitCents <= 0,
  };
}
