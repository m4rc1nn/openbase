import type { DeliveryDetail } from "@openbase/contracts";
import type { DeliveryLineDraft } from "./delivery-items-helpers";

export function toLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function localDateTimeInputToIso(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

export function detailToDraftLines(
  detail: DeliveryDetail,
): DeliveryLineDraft[] {
  return detail.items.map((item) => ({
    localKey: item.id,
    id: item.id,
    variantId: item.variantId,
    productId: item.productId,
    productName: item.productName,
    variantName: item.variantName,
    sku: item.sku,
    ean: item.ean,
    imageUrl: item.imageUrl,
    quantity: item.quantity,
    initialQuantity: item.quantity,
    consumedQuantity: item.consumedQuantity,
    remainingQuantity: item.remainingQuantity,
    currentOnHand: item.currentOnHand,
    expiresAt: item.expiresAt ?? "",
    unitPurchasePriceGross: item.unitPurchasePriceGross ?? "",
    currency: item.currency,
  }));
}

export interface StockDeltaSummaryEntry {
  readonly variantId: string;
  readonly label: string;
  readonly sku: string;
  readonly delta: number;
  readonly isNewLine: boolean;
}

export function computeStockDeltaSummary(
  original: DeliveryDetail,
  lines: readonly DeliveryLineDraft[],
): StockDeltaSummaryEntry[] {
  const byVariant = new Map<
    string,
    { label: string; sku: string; delta: number; isNewLine: boolean }
  >();
  const keptIds = new Set<string>();

  for (const line of lines) {
    const label =
      line.variantName && line.variantName !== line.productName
        ? `${line.productName} · ${line.variantName}`
        : line.productName;
    if (line.id) {
      keptIds.add(line.id);
      const originalItem = original.items.find((item) => item.id === line.id);
      const delta = originalItem ? line.quantity - originalItem.quantity : 0;
      if (delta !== 0) {
        const prev = byVariant.get(line.variantId);
        byVariant.set(line.variantId, {
          label,
          sku: line.sku,
          delta: (prev?.delta ?? 0) + delta,
          isNewLine: prev?.isNewLine ?? false,
        });
      }
    } else {
      const prev = byVariant.get(line.variantId);
      byVariant.set(line.variantId, {
        label,
        sku: line.sku,
        delta: (prev?.delta ?? 0) + line.quantity,
        isNewLine: true,
      });
    }
  }

  for (const originalItem of original.items) {
    if (!keptIds.has(originalItem.id)) {
      const label =
        originalItem.variantName &&
        originalItem.variantName !== originalItem.productName
          ? `${originalItem.productName} · ${originalItem.variantName}`
          : originalItem.productName;
      const prev = byVariant.get(originalItem.variantId);
      byVariant.set(originalItem.variantId, {
        label,
        sku: originalItem.sku,
        delta: (prev?.delta ?? 0) - originalItem.quantity,
        isNewLine: prev?.isNewLine ?? false,
      });
    }
  }

  return Array.from(byVariant.entries())
    .filter(([, entry]) => entry.delta !== 0)
    .map(([variantId, entry]) => ({ variantId, ...entry }));
}

export function hasShortReceivedItems(
  original: DeliveryDetail,
  lines: readonly DeliveryLineDraft[],
): boolean {
  const orderedByVariant = new Map<string, number>();
  for (const item of original.items) {
    orderedByVariant.set(
      item.variantId,
      (orderedByVariant.get(item.variantId) ?? 0) + item.quantity,
    );
  }
  const receivedByVariant = new Map<string, number>();
  for (const line of lines) {
    receivedByVariant.set(
      line.variantId,
      (receivedByVariant.get(line.variantId) ?? 0) + line.quantity,
    );
  }
  for (const [variantId, orderedQty] of orderedByVariant.entries()) {
    const receivedQty = receivedByVariant.get(variantId) ?? 0;
    if (receivedQty < orderedQty) {
      return true;
    }
  }
  return false;
}
