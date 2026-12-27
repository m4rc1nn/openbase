"use client";

import { useMemo, useRef, useState } from "react";
import { Loader2, PackageSearch, Plus, Search, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  MAX_DELIVERY_ITEMS,
  ProductStatus,
  ProductVariantKind,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { useDebouncedValue } from "@/components/openbase/entity-picker-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useInfiniteProducts } from "@/hooks/use-catalog-queries";
import { listProducts } from "@/lib/api";
import { formatMoney } from "@/lib/formatters";
import { BrowseStoragePickerDialog } from "./browse-storage-picker-dialog";
import { DeliveryItemRow } from "./delivery-item-row";
import {
  computeDeliveryDraftTotal,
  makeDraftFromVariant,
  parseOptionalPriceInput,
  type DeliveryLineDraft,
} from "./delivery-items-helpers";

export {
  computeDeliveryDraftTotal,
  parseOptionalPriceInput,
  type DeliveryLineDraft,
};

export interface DeliveryItemsEditorProps {
  readonly value: readonly DeliveryLineDraft[];
  readonly onChange: (next: readonly DeliveryLineDraft[]) => void;
  readonly isEditMode?: boolean;
  readonly isReceiveMode?: boolean;
  readonly disabled?: boolean;
  readonly hideFooterSummary?: boolean;
}

export function DeliveryItemsEditor({
  value,
  onChange,
  isEditMode = false,
  isReceiveMode = false,
  disabled = false,
  hideFooterSummary = false,
}: DeliveryItemsEditorProps) {
  const t = useTranslations("deliveries");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [bulkExpiry, setBulkExpiry] = useState("");
  const [bulkQty, setBulkQty] = useState("1");
  const [barcodeNoMatch, setBarcodeNoMatch] = useState<string | null>(null);
  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const barcodeLookupInFlightRef = useRef(false);

  const isAtLimit = value.length >= MAX_DELIVERY_ITEMS;
  const isLocked = disabled || isAtLimit;
  const showQuickSearchPanel = search.trim().length > 0;

  const productsQuery = useInfiniteProducts(
    {
      status: ProductStatus.ACTIVE,
      kind: ProductVariantKind.STANDARD,
      search: debouncedSearch || undefined,
      limit: 15,
    },
    showQuickSearchPanel,
  );

  const candidateProducts = useMemo(() => {
    if (!showQuickSearchPanel) return [];
    const pages = productsQuery.data?.pages ?? [];
    const seenProducts = new Set<string>();
    const results: Array<{
      readonly product: ProductSummary;
      readonly variants: readonly ProductVariant[];
    }> = [];

    for (const page of pages) {
      for (const product of page.data) {
        if (seenProducts.has(product.id)) {
          continue;
        }
        seenProducts.add(product.id);
        const standardVariants = product.variants.filter(
          (variant) => variant.kind !== ProductVariantKind.BUNDLE,
        );
        if (standardVariants.length > 0) {
          results.push({ product, variants: standardVariants });
        }
      }
    }
    return results;
  }, [productsQuery.data, showQuickSearchPanel]);

  const handleAddVariant = (
    product: ProductSummary,
    variant: ProductVariant,
    incrementIfExists = false,
  ) => {
    if (disabled) return;
    if (incrementIfExists) {
      const existingIdx = value.findIndex(
        (line) =>
          line.variantId === variant.id &&
          line.expiresAt.trim().length === 0 &&
          line.consumedQuantity === 0,
      );
      if (existingIdx !== -1) {
        const next = value.map((line, idx) =>
          idx === existingIdx ? { ...line, quantity: line.quantity + 1 } : line,
        );
        onChange(next);
        toast.success(t("barcodeIncremented", { sku: variant.sku }));
        return;
      }
    }
    if (isAtLimit) return;
    onChange([...value, makeDraftFromVariant(product, variant)]);
  };

  const handleAddAllVariants = (
    product: ProductSummary,
    variants: readonly ProductVariant[],
  ) => {
    if (isLocked) return;
    const remainingCapacity = MAX_DELIVERY_ITEMS - value.length;
    const existingIds = new Set(value.map((line) => line.variantId));
    const toAdd = variants
      .filter((variant) => !existingIds.has(variant.id))
      .slice(0, remainingCapacity)
      .map((variant) => makeDraftFromVariant(product, variant));

    if (toAdd.length === 0) {
      const fallback = variants
        .slice(0, remainingCapacity)
        .map((variant) => makeDraftFromVariant(product, variant));
      onChange([...value, ...fallback]);
      return;
    }
    onChange([...value, ...toAdd]);
  };

  const handleSearchKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();

    const rawQuery = search.trim();
    const query = rawQuery.toLowerCase();
    if (!query || disabled || barcodeLookupInFlightRef.current) {
      return;
    }

    barcodeLookupInFlightRef.current = true;
    setIsLookingUpBarcode(true);
    setBarcodeNoMatch(null);

    void listProducts({
      status: ProductStatus.ACTIVE,
      kind: ProductVariantKind.STANDARD,
      search: rawQuery,
      limit: 15,
    })
      .then((res) => {
        for (const product of res.data) {
          const exact = product.variants.find(
            (variant) =>
              variant.kind !== ProductVariantKind.BUNDLE &&
              ((variant.ean && variant.ean.toLowerCase() === query) ||
                variant.sku.toLowerCase() === query),
          );
          if (exact) {
            handleAddVariant(product, exact, true);
            setSearch("");
            setBarcodeNoMatch(null);
            return;
          }
        }
        setBarcodeNoMatch(rawQuery);
      })
      .catch((err: unknown) => {
        setBarcodeNoMatch(null);
        toast.error(
          t("barcodeLookupFailed"),
          err instanceof Error ? err.message : undefined,
        );
      })
      .finally(() => {
        barcodeLookupInFlightRef.current = false;
        setIsLookingUpBarcode(false);
      });
  };

  const updateLine = (localKey: string, patch: Partial<DeliveryLineDraft>) => {
    onChange(
      value.map((line) =>
        line.localKey === localKey ? { ...line, ...patch } : line,
      ),
    );
  };

  const handleDuplicateLine = (source: DeliveryLineDraft) => {
    if (isLocked) return;
    const index = value.findIndex((line) => line.localKey === source.localKey);
    if (index === -1) return;
    const clone: DeliveryLineDraft = {
      localKey: crypto.randomUUID(),
      variantId: source.variantId,
      productId: source.productId,
      productName: source.productName,
      variantName: source.variantName,
      sku: source.sku,
      ean: source.ean,
      imageUrl: source.imageUrl,
      quantity: 1,
      consumedQuantity: 0,
      remainingQuantity: 0,
      currentOnHand: source.currentOnHand,
      expiresAt: "",
      unitPurchasePriceGross: source.unitPurchasePriceGross,
      currency: source.currency,
    };
    const next = [...value];
    next.splice(index + 1, 0, clone);
    onChange(next);
  };

  const handleRemoveLine = (line: DeliveryLineDraft) => {
    if (disabled || line.consumedQuantity > 0) return;
    onChange(value.filter((item) => item.localKey !== line.localKey));
  };

  const handleApplyBulkExpiry = (onlyEmpty: boolean) => {
    if (!bulkExpiry.trim()) return;
    onChange(
      value.map((line) => {
        if (onlyEmpty && line.expiresAt.trim().length > 0) {
          return line;
        }
        return { ...line, expiresAt: bulkExpiry.trim() };
      }),
    );
    toast.success(t("bulkHelpers.appliedExpiryTitle"));
  };

  const handleApplyBulkQuantity = () => {
    const parsed = Number.parseInt(bulkQty, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    onChange(
      value.map((line) => ({
        ...line,
        quantity: Math.max(Math.max(1, line.consumedQuantity), parsed),
      })),
    );
    toast.success(t("bulkHelpers.appliedQuantityTitle"));
  };

  const totalUnits = value.reduce((sum, line) => sum + line.quantity, 0);
  const draftTotal = useMemo(() => computeDeliveryDraftTotal(value), [value]);
  const existingVariantIds = useMemo(
    () => new Set(value.map((line) => line.variantId)),
    [value],
  );

  return (
    <div className={hideFooterSummary ? "space-y-3" : "space-y-4"}>
      <div className={hideFooterSummary ? "space-y-2 px-5 pb-3" : "space-y-2"}>
        <div className="flex flex-nowrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (barcodeNoMatch !== null) {
                  setBarcodeNoMatch(null);
                }
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={t("addSearchPlaceholder")}
              aria-label={t("addSearchPlaceholder")}
              disabled={isLocked || isLookingUpBarcode}
              className="h-9 bg-background pr-8 pl-9"
            />
            {search ? (
              <button
                type="button"
                aria-label={tCommon("close")}
                onClick={() => {
                  setSearch("");
                  setBarcodeNoMatch(null);
                }}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 shrink-0"
            disabled={isLocked}
            aria-label={t("browseStorage")}
            onClick={() => setPickerOpen(true)}
          >
            <PackageSearch aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">{t("browseStorage")}</span>
          </Button>
        </div>

        {barcodeNoMatch ? (
          <p
            role="status"
            className="px-1 text-xs text-amber-700 dark:text-amber-300"
          >
            {t("barcodeNoMatch", { code: barcodeNoMatch })}
          </p>
        ) : null}

        {showQuickSearchPanel ? (
          <div className="rounded-lg border bg-muted/20 p-2.5">
            {productsQuery.error ? (
              <ProblemAlert
                error={productsQuery.error}
                showIcon
                title={t("loadProductsErrorTitle")}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void productsQuery.refetch()}
                  >
                    {tCommon("retry")}
                  </Button>
                }
              />
            ) : productsQuery.isPending ? (
              <div className="flex items-center gap-2 px-1 py-2 text-xs text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                <span>{tCommon("loading")}</span>
              </div>
            ) : candidateProducts.length === 0 ? (
              <p className="px-1 py-2 text-xs text-muted-foreground">
                {t("noMatchingProducts")}
              </p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {candidateProducts.map(({ product, variants }) => (
                  <div
                    key={product.id}
                    className="rounded-md border bg-background p-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <EntityThumbnail
                          src={product.imageUrl}
                          alt={product.name}
                          size="sm"
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {product.name}
                        </span>
                      </div>
                      {variants.length > 1 ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={isLocked}
                          onClick={() =>
                            handleAddAllVariants(product, variants)
                          }
                        >
                          <Plus aria-hidden="true" className="size-3.5" />
                          <span>
                            {t("addAllVariants", { count: variants.length })}
                          </span>
                        </Button>
                      ) : null}
                    </div>

                    <div className="space-y-1">
                      {variants.map((variant) => (
                        <div
                          key={variant.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded px-2 py-1 text-xs hover:bg-muted/50"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-medium text-foreground">
                              {variant.name}
                            </span>
                            <span
                              translate="no"
                              className="ml-2 font-mono text-muted-foreground"
                            >
                              {variant.sku}
                            </span>
                            {variant.ean ? (
                              <span
                                translate="no"
                                className="ml-2 font-mono text-muted-foreground"
                              >
                                {variant.ean}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-muted-foreground tabular-nums">
                              {t("line.currentStock", {
                                count: variant.totalOnHand,
                              })}
                            </span>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={isLocked}
                              onClick={() => {
                                handleAddVariant(product, variant);
                                setSearch("");
                              }}
                            >
                              <Plus aria-hidden="true" className="size-3" />
                              <span>{t("addVariant")}</span>
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {productsQuery.hasNextPage ? (
                  <div className="pt-1 text-center">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={productsQuery.isFetchingNextPage}
                      onClick={() => void productsQuery.fetchNextPage()}
                    >
                      {t("loadMoreProducts")}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {value.length >= 2 ? (
        <details
          className={
            hideFooterSummary
              ? "mx-5 rounded-lg border bg-muted/20 px-3 py-2 text-xs"
              : "rounded-lg border bg-muted/20 px-3 py-2 text-xs"
          }
        >
          <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
            {t("bulkHelpers.toggle")}
          </summary>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t pt-2.5">
            <span className="font-medium text-foreground">
              {t("bulkHelpers.label")}:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                type="date"
                value={bulkExpiry}
                disabled={disabled}
                onChange={(event) => setBulkExpiry(event.target.value)}
                aria-label={t("bulkHelpers.expiryPlaceholder")}
                className="h-8 w-full min-w-0 bg-background text-xs sm:w-40"
              />
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled || !bulkExpiry.trim()}
                onClick={() => handleApplyBulkExpiry(true)}
              >
                {t("bulkHelpers.applyExpiryEmptyOnly")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled || !bulkExpiry.trim()}
                onClick={() => handleApplyBulkExpiry(false)}
              >
                {t("bulkHelpers.applyExpiry")}
              </Button>
            </div>

            <div className="flex items-center gap-1.5 sm:ml-auto">
              <Input
                type="number"
                min={1}
                value={bulkQty}
                disabled={disabled}
                onChange={(event) => setBulkQty(event.target.value)}
                aria-label={t("bulkHelpers.quantityPlaceholder")}
                className="h-8 w-20 bg-background text-xs tabular-nums"
              />
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={handleApplyBulkQuantity}
              >
                {t("bulkHelpers.applyQuantity")}
              </Button>
            </div>
          </div>
        </details>
      ) : null}

      {value.length === 0 ? (
        <div
          className={
            hideFooterSummary
              ? "border-t border-dashed px-5 py-10 text-center text-sm text-muted-foreground"
              : "rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground"
          }
        >
          {t("emptyItems")}
        </div>
      ) : (
        <div
          className={
            hideFooterSummary
              ? "overflow-hidden border-t"
              : "overflow-hidden rounded-lg border bg-card"
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-sm">
              <thead>
                <tr className="sticky top-0 z-10 border-b bg-muted/60 text-left text-xs font-medium text-muted-foreground backdrop-blur">
                  <th className="px-4 py-2.5">{t("line.variant")}</th>
                  <th className="px-2.5 py-2.5">{t("line.quantity")}</th>
                  <th className="px-2.5 py-2.5">{t("line.expiryDate")}</th>
                  <th className="px-2.5 py-2.5">{t("line.unitPrice")}</th>
                  <th className="px-2.5 py-2.5 text-right">
                    {t("line.subtotal")}
                  </th>
                  <th className="w-px px-3 py-2.5">
                    <span className="sr-only">{t("columns.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {value.map((line, index) => (
                  <DeliveryItemRow
                    key={line.localKey}
                    line={line}
                    rowIndex={index}
                    isEditMode={isEditMode}
                    isReceiveMode={isReceiveMode}
                    disabled={disabled}
                    isLocked={isLocked}
                    onUpdate={updateLine}
                    onDuplicate={handleDuplicateLine}
                    onRemove={handleRemoveLine}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {hideFooterSummary ? null : (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-4 py-2.5 text-xs font-medium tabular-nums">
              <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                <span>{t("summary.lines", { count: value.length })}</span>
                <span className="text-foreground">
                  {t("summary.totalUnits", { count: totalUnits })}
                </span>
              </div>
              {draftTotal ? (
                <span className="text-sm font-semibold text-foreground">
                  {t("summary.totalCost", {
                    amount: formatMoney(
                      draftTotal.total,
                      draftTotal.currency,
                      locale,
                    ),
                  })}
                </span>
              ) : null}
            </div>
          )}
        </div>
      )}

      <BrowseStoragePickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        remainingCapacity={Math.max(0, MAX_DELIVERY_ITEMS - value.length)}
        existingVariantIds={existingVariantIds}
        onAddVariants={(entries) => {
          const toAdd = entries
            .slice(0, Math.max(0, MAX_DELIVERY_ITEMS - value.length))
            .map(({ product, variant }) =>
              makeDraftFromVariant(product, variant),
            );
          if (toAdd.length > 0) {
            onChange([...value, ...toAdd]);
          }
        }}
      />
    </div>
  );
}
