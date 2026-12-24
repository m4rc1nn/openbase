import type {
  BulkEditProductLatestValues,
  BulkEditProductPreviewRow,
} from "@openbase/contracts";
import { Input } from "@/components/ui/input";
import {
  computeVariantMargin,
  getMarginToneClass,
} from "@/features/products/margin";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import type { BulkEditFieldDef } from "@/components/bulk-edit";

export interface VariantDraft {
  readonly variantName: string;
  readonly sku: string;
  readonly ean: string;
  readonly priceGross: string;
  readonly currency: string;
  readonly vatRate: string;
  readonly purchasePriceGross: string;
  readonly stockQuantity: string;
  readonly safetyStock: string;
  readonly minStockAlert: string;
}

export interface VariantValidationErrors {
  readonly variantName?: "variantNameInvalid";
  readonly sku?: "skuInvalid";
  readonly priceGross?: "priceInvalid";
  readonly currency?: "currencyInvalid";
  readonly vatRate?: "vatInvalid";
  readonly purchasePriceGross?: "purchasePriceInvalid";
  readonly stockQuantity?: "stockInvalid";
  readonly safetyStock?: "safetyStockInvalid";
  readonly minStockAlert?: "minStockAlertInvalid";
}

export const DEFAULT_VARIANT_FIELDS = ["variantName"] as const;

export function variantRowToDraft(
  row: BulkEditProductPreviewRow,
): VariantDraft {
  return {
    variantName: row.variantName,
    sku: row.sku,
    ean: row.ean ?? "",
    priceGross: row.priceGross,
    currency: row.currency,
    vatRate: row.vatRate ?? "",
    purchasePriceGross: row.purchasePriceGross ?? "",
    stockQuantity:
      row.stockOnHand !== null && row.stockOnHand !== undefined
        ? String(row.stockOnHand)
        : "",
    safetyStock:
      row.safetyStock !== null && row.safetyStock !== undefined
        ? String(row.safetyStock)
        : "",
    minStockAlert:
      row.minStockAlert !== null && row.minStockAlert !== undefined
        ? String(row.minStockAlert)
        : "",
  };
}

export function isVariantFieldDirty(
  field: keyof VariantDraft,
  draft: VariantDraft,
  baseline: BulkEditProductPreviewRow,
): boolean {
  const base = variantRowToDraft(baseline);
  if (
    field === "priceGross" ||
    field === "vatRate" ||
    field === "purchasePriceGross"
  ) {
    const aStr = draft[field].trim();
    const bStr = base[field].trim();
    if (aStr === "" && bStr === "") return false;
    if (aStr === "" || bStr === "") return true;
    const a = Number(aStr);
    const b = Number(bStr);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Math.abs(a - b) > 0.0001;
    }
  }
  return draft[field].trim() !== base[field].trim();
}

export function isVariantRowDirty(
  draft: VariantDraft,
  baseline: BulkEditProductPreviewRow,
  activeFields?: readonly string[],
): boolean {
  const active = activeFields ? new Set(activeFields) : null;
  const checks: (keyof VariantDraft)[] = [
    "variantName",
    "sku",
    "ean",
    "priceGross",
    "currency",
    "vatRate",
    "purchasePriceGross",
    "stockQuantity",
    "safetyStock",
    "minStockAlert",
  ];
  return checks.some(
    (field) =>
      (!active || active.has(field)) &&
      isVariantFieldDirty(field, draft, baseline),
  );
}

export function resetVariantDraftField(
  draft: VariantDraft,
  baseline: BulkEditProductPreviewRow,
  fieldId: string,
): VariantDraft {
  const base = variantRowToDraft(baseline);
  switch (fieldId) {
    case "variantName":
      return { ...draft, variantName: base.variantName };
    case "sku":
      return { ...draft, sku: base.sku };
    case "ean":
      return { ...draft, ean: base.ean };
    case "priceGross":
      return { ...draft, priceGross: base.priceGross };
    case "currency":
      return { ...draft, currency: base.currency };
    case "vatRate":
      return { ...draft, vatRate: base.vatRate };
    case "purchasePriceGross":
      return { ...draft, purchasePriceGross: base.purchasePriceGross };
    case "stockQuantity":
      return { ...draft, stockQuantity: base.stockQuantity };
    case "safetyStock":
      return { ...draft, safetyStock: base.safetyStock };
    case "minStockAlert":
      return { ...draft, minStockAlert: base.minStockAlert };
    default:
      return draft;
  }
}

export function validateVariantDraft(
  draft: VariantDraft,
  baseline: BulkEditProductPreviewRow,
  canEditCatalog: boolean,
  canEditStock: boolean,
  purchaseCostEnabled: boolean,
  activeFields?: readonly string[],
): VariantValidationErrors {
  const active = activeFields ? new Set(activeFields) : null;
  const errors: {
    variantName?: "variantNameInvalid";
    sku?: "skuInvalid";
    priceGross?: "priceInvalid";
    currency?: "currencyInvalid";
    vatRate?: "vatInvalid";
    purchasePriceGross?: "purchasePriceInvalid";
    stockQuantity?: "stockInvalid";
    safetyStock?: "safetyStockInvalid";
    minStockAlert?: "minStockAlertInvalid";
  } = {};

  if (canEditCatalog) {
    if (!active || active.has("variantName")) {
      const nameTrimmed = draft.variantName.trim();
      if (nameTrimmed.length === 0 || nameTrimmed.length > 255) {
        errors.variantName = "variantNameInvalid";
      }
    }
    if (!active || active.has("sku")) {
      const skuTrimmed = draft.sku.trim();
      if (skuTrimmed.length === 0 || skuTrimmed.length > 128) {
        errors.sku = "skuInvalid";
      }
    }
    if (!active || active.has("priceGross")) {
      const parsedPrice = Number(draft.priceGross);
      if (
        draft.priceGross.trim().length === 0 ||
        !Number.isFinite(parsedPrice) ||
        parsedPrice < 0
      ) {
        errors.priceGross = "priceInvalid";
      }
    }
    if (
      (!active || active.has("currency")) &&
      !/^[A-Za-z]{3}$/.test(draft.currency.trim())
    ) {
      errors.currency = "currencyInvalid";
    }
    if (!active || active.has("vatRate")) {
      const vatTrimmed = draft.vatRate.trim();
      if (vatTrimmed.length > 0) {
        const parsedVat = Number(vatTrimmed);
        if (!Number.isFinite(parsedVat) || parsedVat < 0 || parsedVat > 100) {
          errors.vatRate = "vatInvalid";
        }
      }
    }
    if (purchaseCostEnabled && (!active || active.has("purchasePriceGross"))) {
      const purchaseTrimmed = draft.purchasePriceGross.trim();
      if (purchaseTrimmed.length > 0) {
        const parsedPurchase = Number(purchaseTrimmed);
        if (!Number.isFinite(parsedPurchase) || parsedPurchase < 0) {
          errors.purchasePriceGross = "purchasePriceInvalid";
        }
      }
    }
  }

  if (
    canEditStock &&
    baseline.stockOnHand !== null &&
    (!active || active.has("stockQuantity"))
  ) {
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

  if (
    canEditStock &&
    baseline.stockOnHand !== null &&
    (!active || active.has("safetyStock"))
  ) {
    const trimmedSafety = draft.safetyStock.trim();
    const parsedSafety = Number(trimmedSafety);
    if (
      trimmedSafety.length === 0 ||
      !Number.isInteger(parsedSafety) ||
      parsedSafety < 0
    ) {
      errors.safetyStock = "safetyStockInvalid";
    }
  }

  if (
    canEditStock &&
    baseline.stockOnHand !== null &&
    (!active || active.has("minStockAlert"))
  ) {
    const trimmedAlert = draft.minStockAlert.trim();
    if (trimmedAlert.length > 0) {
      const parsedAlert = Number(trimmedAlert);
      if (!Number.isInteger(parsedAlert) || parsedAlert < 0) {
        errors.minStockAlert = "minStockAlertInvalid";
      }
    }
  }

  return errors;
}

export function applyVariantLatestBaseline(
  row: BulkEditProductPreviewRow,
  latest: BulkEditProductLatestValues,
): BulkEditProductPreviewRow {
  return {
    ...row,
    variantName: latest.variantName ?? row.variantName,
    sku: latest.sku,
    ean: latest.ean,
    vatRate: latest.vatRate !== undefined ? latest.vatRate : row.vatRate,
    purchasePriceGross:
      latest.purchasePriceGross !== undefined
        ? latest.purchasePriceGross
        : row.purchasePriceGross,
    priceGross: latest.priceGross,
    currency: latest.currency,
    updatedAt: latest.updatedAt,
    stockOnHand:
      latest.stockOnHand !== null ? latest.stockOnHand : row.stockOnHand,
    stockVersion:
      latest.stockVersion !== null ? latest.stockVersion : row.stockVersion,
    safetyStock:
      latest.safetyStock !== undefined ? latest.safetyStock : row.safetyStock,
    minStockAlert:
      latest.minStockAlert !== undefined
        ? latest.minStockAlert
        : row.minStockAlert,
  };
}

export interface CreateVariantFieldsOptions {
  readonly canEditCatalog: boolean;
  readonly canEditStock: boolean;
  readonly purchaseCostEnabled: boolean;
  readonly locale?: string;
  readonly onUpdateField: (
    variantId: string,
    field: keyof VariantDraft,
    value: string,
  ) => void;
  readonly getValidationError: (
    variantId: string,
    field: keyof VariantValidationErrors,
  ) => string | undefined;
  readonly labels: {
    readonly variantName: string;
    readonly sku: string;
    readonly ean: string;
    readonly priceGross: string;
    readonly vatRate: string;
    readonly purchasePriceGross: string;
    readonly stock: string;
    readonly safetyStock: string;
    readonly minStockAlert: string;
    readonly wasStock: (qty: number) => string;
  };
}

export function createVariantFields({
  canEditCatalog,
  canEditStock,
  purchaseCostEnabled,
  locale = "en",
  onUpdateField,
  getValidationError,
  labels,
}: CreateVariantFieldsOptions): readonly BulkEditFieldDef<
  BulkEditProductPreviewRow,
  VariantDraft
>[] {
  return [
    {
      id: "variantName",
      label: labels.variantName,
      widthClass: "min-w-56",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) =>
        isVariantFieldDirty("variantName", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "variantName"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="text"
          value={draft.variantName}
          disabled={!canEditCatalog}
          aria-label={`${row.productName} ${labels.variantName}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="variantName"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "variantName", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 text-sm",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
    {
      id: "sku",
      label: labels.sku,
      widthClass: "min-w-40",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) => isVariantFieldDirty("sku", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "sku"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="text"
          value={draft.sku}
          disabled={!canEditCatalog}
          aria-label={`${row.productName} ${labels.sku}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="sku"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "sku", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 font-mono text-xs",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
    {
      id: "ean",
      label: labels.ean,
      widthClass: "min-w-40",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) => isVariantFieldDirty("ean", draft, row),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="text"
          value={draft.ean}
          disabled={!canEditCatalog}
          aria-label={`${row.productName} ${labels.ean}`}
          data-bulk-col="ean"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "ean", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 font-mono text-xs",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
          )}
        />
      ),
    },
    {
      id: "vatRate",
      label: labels.vatRate,
      widthClass: "min-w-28",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) => isVariantFieldDirty("vatRate", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "vatRate"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="number"
          step="0.01"
          min="0"
          max="100"
          value={draft.vatRate}
          disabled={!canEditCatalog}
          aria-label={`${row.productName} ${labels.vatRate}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="vatRate"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "vatRate", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 text-right text-sm tabular-nums",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
    {
      id: "priceGross",
      label: labels.priceGross,
      widthClass: "min-w-32",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) =>
        isVariantFieldDirty("priceGross", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "priceGross"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="number"
          step="0.01"
          min="0"
          value={draft.priceGross}
          disabled={!canEditCatalog}
          aria-label={`${row.productName} ${labels.priceGross}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="priceGross"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "priceGross", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 text-right text-sm tabular-nums",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
    {
      id: "purchasePriceGross",
      label: labels.purchasePriceGross,
      widthClass: "min-w-32",
      hidden: !purchaseCostEnabled,
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) =>
        isVariantFieldDirty("purchasePriceGross", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "purchasePriceGross"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => {
        const margin =
          draft.purchasePriceGross.trim().length > 0 && !errorMessage
            ? computeVariantMargin(draft.priceGross, draft.purchasePriceGross)
            : null;
        const marginCurrency =
          draft.currency.trim().length === 3
            ? draft.currency.trim().toUpperCase()
            : row.currency;

        return (
          <div className="space-y-1">
            <Input
              type="number"
              step="0.01"
              min="0"
              value={draft.purchasePriceGross}
              disabled={!canEditCatalog}
              aria-label={`${row.productName} ${labels.purchasePriceGross}`}
              aria-invalid={Boolean(errorMessage)}
              data-bulk-col="purchasePriceGross"
              data-bulk-row-idx={rowIndex}
              onChange={(e) =>
                onUpdateField(rowId, "purchasePriceGross", e.target.value)
              }
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              className={cn(
                "h-9 text-right text-sm tabular-nums",
                isDirty && "border-primary/70 ring-1 ring-primary/20",
                errorMessage && "border-destructive",
              )}
            />
            {margin ? (
              <p
                className={cn(
                  "text-right text-[11px] font-medium whitespace-nowrap tabular-nums",
                  getMarginToneClass(
                    margin.profitPerUnit,
                    margin.marginPercent,
                  ),
                )}
              >
                {`${margin.profitPerUnit > 0 ? "+" : ""}${formatMoney(
                  margin.profitPerUnit,
                  marginCurrency,
                  locale,
                )}${
                  margin.marginPercent !== null
                    ? ` · ${margin.marginPercent.toFixed(1)}%`
                    : ""
                }`}
              </p>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "stockQuantity",
      label: labels.stock,
      widthClass: "min-w-32",
      hidden: !canEditStock,
      readOnly: !canEditStock,
      supportsPaste: true,
      isFieldDirty: (draft, row) =>
        isVariantFieldDirty("stockQuantity", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "stockQuantity"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <div className="space-y-1">
          <Input
            type="number"
            step="1"
            min="0"
            value={draft.stockQuantity}
            disabled={!canEditStock || row.stockOnHand === null}
            aria-label={`${row.productName} ${labels.stock}`}
            aria-invalid={Boolean(errorMessage)}
            data-bulk-col="stockQuantity"
            data-bulk-row-idx={rowIndex}
            onChange={(e) =>
              onUpdateField(rowId, "stockQuantity", e.target.value)
            }
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className={cn(
              "h-9 text-right text-sm tabular-nums",
              isDirty && "border-primary/70 ring-1 ring-primary/20",
              errorMessage && "border-destructive",
            )}
          />
          {isDirty && row.stockOnHand !== null ? (
            <p className="text-right text-[11px] text-muted-foreground tabular-nums">
              {labels.wasStock(row.stockOnHand)}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "safetyStock",
      label: labels.safetyStock,
      widthClass: "min-w-28",
      hidden: !canEditStock,
      readOnly: !canEditStock,
      supportsPaste: true,
      isFieldDirty: (draft, row) =>
        isVariantFieldDirty("safetyStock", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "safetyStock"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="number"
          step="1"
          min="0"
          value={draft.safetyStock}
          disabled={!canEditStock || row.stockOnHand === null}
          aria-label={`${row.productName} ${labels.safetyStock}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="safetyStock"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "safetyStock", e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 text-right text-sm tabular-nums",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
    {
      id: "minStockAlert",
      label: labels.minStockAlert,
      widthClass: "min-w-28",
      hidden: !canEditStock,
      readOnly: !canEditStock,
      supportsPaste: true,
      isFieldDirty: (draft, row) =>
        isVariantFieldDirty("minStockAlert", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "minStockAlert"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
        onPaste,
      }) => (
        <Input
          type="number"
          step="1"
          min="0"
          placeholder="—"
          value={draft.minStockAlert}
          disabled={!canEditStock || row.stockOnHand === null}
          aria-label={`${row.productName} ${labels.minStockAlert}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="minStockAlert"
          data-bulk-row-idx={rowIndex}
          onChange={(e) =>
            onUpdateField(rowId, "minStockAlert", e.target.value)
          }
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            "h-9 text-right text-sm tabular-nums",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
  ];
}
