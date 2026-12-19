import type { BulkEditProductPreviewRow } from "@openbase/contracts";

export interface EditableRowDraft {
  readonly sku: string;
  readonly ean: string;
  readonly priceGross: string;
  readonly currency: string;
  readonly stockQuantity: string;
}

export type SkuValidationKey = "skuInvalid";
export type PriceValidationKey = "priceInvalid";
export type CurrencyValidationKey = "currencyInvalid";
export type StockValidationKey = "stockInvalid";

export interface RowValidationErrors {
  readonly sku?: SkuValidationKey;
  readonly priceGross?: PriceValidationKey;
  readonly currency?: CurrencyValidationKey;
  readonly stockQuantity?: StockValidationKey;
}

export function omitKey<T>(
  record: Record<string, T>,
  keyToRemove: string,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== keyToRemove),
  );
}

export function rowToDraft(row: BulkEditProductPreviewRow): EditableRowDraft {
  return {
    sku: row.sku,
    ean: row.ean ?? "",
    priceGross: row.priceGross,
    currency: row.currency,
    stockQuantity:
      row.stockOnHand !== null && row.stockOnHand !== undefined
        ? String(row.stockOnHand)
        : "",
  };
}

export function validateDraft(
  draft: EditableRowDraft,
  baseline: BulkEditProductPreviewRow,
  canEditCatalog: boolean,
  canEditStock: boolean,
): RowValidationErrors {
  const errors: {
    sku?: SkuValidationKey;
    priceGross?: PriceValidationKey;
    currency?: CurrencyValidationKey;
    stockQuantity?: StockValidationKey;
  } = {};

  if (canEditCatalog) {
    if (draft.sku.trim().length === 0 || draft.sku.trim().length > 128) {
      errors.sku = "skuInvalid";
    }
    const parsedPrice = Number(draft.priceGross);
    if (
      draft.priceGross.trim().length === 0 ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0
    ) {
      errors.priceGross = "priceInvalid";
    }
    if (!/^[A-Za-z]{3}$/.test(draft.currency.trim())) {
      errors.currency = "currencyInvalid";
    }
  }

  if (canEditStock && baseline.stockOnHand !== null) {
    const trimmedStock = draft.stockQuantity.trim();
    const parsedStock = Number(trimmedStock);
    if (
      trimmedStock.length === 0 ||
      !Number.isInteger(parsedStock) ||
      parsedStock < 0
    ) {
      errors.stockQuantity = "stockInvalid";
    }
  }

  return errors;
}

export function isFieldDirty(
  field: keyof EditableRowDraft,
  draft: EditableRowDraft,
  baseline: BulkEditProductPreviewRow,
): boolean {
  const baseDraft = rowToDraft(baseline);
  if (field === "priceGross") {
    const a = Number(draft.priceGross);
    const b = Number(baseDraft.priceGross);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Math.abs(a - b) > 0.0001;
    }
  }
  return draft[field].trim() !== baseDraft[field].trim();
}

export function isRowDirty(
  draft: EditableRowDraft,
  baseline: BulkEditProductPreviewRow,
): boolean {
  return (
    isFieldDirty("sku", draft, baseline) ||
    isFieldDirty("ean", draft, baseline) ||
    isFieldDirty("priceGross", draft, baseline) ||
    isFieldDirty("currency", draft, baseline) ||
    isFieldDirty("stockQuantity", draft, baseline)
  );
}

export function parseIdsParam(raw: string | null): readonly string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result.slice(0, 100);
}
