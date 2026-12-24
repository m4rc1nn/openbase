export interface VariantMarginSummary {
  readonly profitPerUnit: number;
  readonly marginPercent: number | null;
  readonly isLossOrZero: boolean;
}

function toCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim().length === 0) return null;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.round(numeric * 100);
}

/**
 * Computes estimated per-unit product margin from gross selling price and gross
 * purchase cost using integer cents. Returns null when purchase cost is unset.
 */
export function getMarginToneClass(
  profit: number,
  marginPercent: number | null,
): string {
  if (profit < 0) {
    return "text-red-700 dark:text-red-400";
  }
  if (profit === 0 || (marginPercent !== null && marginPercent < 15)) {
    return "text-amber-700 dark:text-amber-400";
  }
  return "text-emerald-700 dark:text-emerald-400";
}

export function computeVariantMargin(
  priceGross: string | number | null | undefined,
  purchasePriceGross: string | number | null | undefined,
): VariantMarginSummary | null {
  const priceCents = toCents(priceGross);
  const costCents = toCents(purchasePriceGross);
  if (priceCents === null || costCents === null) {
    return null;
  }
  const profitCents = priceCents - costCents;
  const marginPercent =
    priceCents > 0 ? (profitCents / priceCents) * 100 : null;
  return {
    profitPerUnit: profitCents / 100,
    marginPercent,
    isLossOrZero: profitCents <= 0,
  };
}
