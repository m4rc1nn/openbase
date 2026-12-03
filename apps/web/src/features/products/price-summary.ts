import type { ProductVariant } from "@openbase/contracts";
import { formatMoney } from "@/lib/formatters";

export interface AggregatedProductStock {
  readonly onHand: number;
  readonly reserved: number;
  readonly sellable: number;
}

export interface CurrencyPriceSummary {
  readonly currency: string;
  readonly min: number;
  readonly max: number;
  readonly formatted: string;
}

/**
 * Aggregates stock across variants while respecting each variant's individual
 * `totalSellable` (which already accounts for per-variant `safetyStock` and
 * non-negative clamping). Never computes sellable as `sum(onHand) - sum(reserved)`.
 */
export function summarizeProductStock(
  variants: readonly ProductVariant[],
): AggregatedProductStock {
  let onHand = 0;
  let reserved = 0;
  let sellable = 0;

  for (const variant of variants) {
    onHand += variant.totalOnHand;
    reserved += variant.totalReserved;
    sellable += variant.totalSellable;
  }

  return { onHand, reserved, sellable };
}

/**
 * Computes per-currency price display for a product's variants.
 * Never combines or compares prices across different currencies.
 */
export function summarizeProductPrices(
  variants: readonly ProductVariant[],
  locale: string,
): readonly CurrencyPriceSummary[] {
  if (variants.length === 0) {
    return [];
  }

  const byCurrency = new Map<
    string,
    { min: number; max: number; minStr: string; maxStr: string }
  >();

  for (const variant of variants) {
    const currency = variant.currency.toUpperCase();
    const numeric = Number.parseFloat(variant.priceGross);
    if (!Number.isFinite(numeric)) {
      continue;
    }

    const existing = byCurrency.get(currency);
    if (!existing) {
      byCurrency.set(currency, {
        min: numeric,
        max: numeric,
        minStr: variant.priceGross,
        maxStr: variant.priceGross,
      });
    } else {
      if (numeric < existing.min) {
        existing.min = numeric;
        existing.minStr = variant.priceGross;
      }
      if (numeric > existing.max) {
        existing.max = numeric;
        existing.maxStr = variant.priceGross;
      }
    }
  }

  const summaries: CurrencyPriceSummary[] = [];
  for (const [currency, bounds] of byCurrency) {
    const formatted =
      Math.abs(bounds.max - bounds.min) < 0.005
        ? formatMoney(bounds.minStr, currency, locale)
        : `${formatMoney(bounds.minStr, currency, locale)} – ${formatMoney(bounds.maxStr, currency, locale)}`;
    summaries.push({
      currency,
      min: bounds.min,
      max: bounds.max,
      formatted,
    });
  }

  return summaries;
}
