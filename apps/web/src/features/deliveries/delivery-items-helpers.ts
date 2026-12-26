import type { ProductSummary, ProductVariant } from "@openbase/contracts";

export interface DeliveryLineDraft {
  readonly localKey: string;
  readonly id?: string;
  readonly variantId: string;
  readonly productId: string;
  readonly productName: string;
  readonly variantName: string;
  readonly sku: string;
  readonly ean: string | null;
  readonly imageUrl: string | null;
  readonly quantity: number;
  readonly initialQuantity?: number;
  readonly consumedQuantity: number;
  readonly remainingQuantity: number;
  readonly currentOnHand: number;
  readonly expiresAt: string;
  readonly unitPurchasePriceGross: string;
  readonly currency: string;
}

export function parseOptionalPriceInput(
  raw: string,
): number | null | "invalid" {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999999999.99) {
    return "invalid";
  }
  return Math.round(parsed * 100) / 100;
}

export function computeDeliveryDraftTotal(
  lines: readonly DeliveryLineDraft[],
): { total: string; currency: string } | null {
  let hasPriced = false;
  let totalCents = 0;
  let currency: string | null = null;

  for (const line of lines) {
    const parsed = parseOptionalPriceInput(line.unitPurchasePriceGross);
    if (parsed === null || parsed === "invalid") {
      continue;
    }
    hasPriced = true;
    const lineCur = line.currency.toUpperCase();
    if (currency === null) {
      currency = lineCur;
    } else if (currency !== lineCur) {
      return null;
    }
    totalCents += Math.round(parsed * 100) * Math.max(0, line.quantity);
  }

  if (!hasPriced || currency === null) {
    return null;
  }
  return { total: (totalCents / 100).toFixed(2), currency };
}

export function makeDraftFromVariant(
  product: ProductSummary,
  variant: ProductVariant,
): DeliveryLineDraft {
  return {
    localKey: crypto.randomUUID(),
    variantId: variant.id,
    productId: product.id,
    productName: product.name,
    variantName: variant.name,
    sku: variant.sku,
    ean: variant.ean,
    imageUrl: variant.imageUrl ?? product.imageUrl ?? null,
    quantity: 1,
    consumedQuantity: 0,
    remainingQuantity: 0,
    currentOnHand: variant.totalOnHand,
    expiresAt: "",
    unitPurchasePriceGross: variant.purchasePriceGross ?? "",
    currency: variant.currency,
  };
}
