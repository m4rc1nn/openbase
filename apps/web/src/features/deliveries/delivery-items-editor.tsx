"use client";

import { useMemo, useRef, useState } from "react";
import { CalendarPlus, Minus, Plus, Search, Trash2, X } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useInfiniteProducts } from "@/hooks/use-catalog-queries";
import { listProducts } from "@/lib/api";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";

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

function makeDraftFromVariant(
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

export interface DeliveryItemsEditorProps {
  readonly value: readonly DeliveryLineDraft[];
  readonly onChange: (next: readonly DeliveryLineDraft[]) => void;
  readonly isEditMode?: boolean;
  readonly disabled?: boolean;
}

export function DeliveryItemsEditor({
  value,
  onChange,
  isEditMode = false,
  disabled = false,
}: DeliveryItemsEditorProps) {
  const t = useTranslations("deliveries");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [bulkExpiry, setBulkExpiry] = useState("");
  const [bulkQty, setBulkQty] = useState("1");
  const [barcodeNoMatch, setBarcodeNoMatch] = useState<string | null>(null);
  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const barcodeLookupInFlightRef = useRef(false);

  const isAtLimit = value.length >= MAX_DELIVERY_ITEMS;
  const isLocked = disabled || isAtLimit;

  const productsQuery = useInfiniteProducts({
    status: ProductStatus.ACTIVE,
    kind: ProductVariantKind.STANDARD,
    search: debouncedSearch || undefined,
    limit: 15,
  });

  const candidateProducts = useMemo(() => {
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
  }, [productsQuery.data]);

  const handleAddVariant = (
    product: ProductSummary,
    variant: ProductVariant,
  ) => {
    if (isLocked) return;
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
    // Always prevent Enter inside product search from submitting the delivery form.
    event.preventDefault();

    const rawQuery = search.trim();
    const query = rawQuery.toLowerCase();
    if (!query || isLocked || barcodeLookupInFlightRef.current) {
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
            handleAddVariant(product, exact);
            setSearch("");
            setBarcodeNoMatch(null);
            return;
          }
        }
        setBarcodeNoMatch(rawQuery);
      })
      .catch(() => {
        setBarcodeNoMatch(rawQuery);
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

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
        <div className="relative">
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
            className="bg-background pl-9"
          />
        </div>

        {barcodeNoMatch ? (
          <p
            role="status"
            className="px-1 text-xs text-amber-700 dark:text-amber-300"
          >
            {t("barcodeNoMatch", { code: barcodeNoMatch })}
          </p>
        ) : null}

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
        ) : candidateProducts.length === 0 ? (
          !productsQuery.isPending ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              {t("noMatchingProducts")}
            </p>
          ) : null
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
                      onClick={() => handleAddAllVariants(product, variants)}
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
                          onClick={() => handleAddVariant(product, variant)}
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

      {value.length >= 2 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
          <span className="font-medium text-foreground">
            {t("bulkHelpers.label")}:
          </span>
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              value={bulkExpiry}
              disabled={disabled}
              onChange={(event) => setBulkExpiry(event.target.value)}
              aria-label={t("bulkHelpers.expiryPlaceholder")}
              className="h-8 w-40 bg-background text-xs"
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
      ) : null}

      {value.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          {t("emptyItems")}
        </div>
      ) : (
        <div className="space-y-2">
          {value.map((line) => {
            const minQty = Math.max(1, line.consumedQuantity);
            const isRemoveBlocked = line.consumedQuantity > 0;
            const parsedPrice = parseOptionalPriceInput(
              line.unitPurchasePriceGross,
            );
            const lineSubtotal =
              parsedPrice !== null && parsedPrice !== "invalid"
                ? (
                    (Math.round(parsedPrice * 100) * line.quantity) /
                    100
                  ).toFixed(2)
                : null;
            const displayLabel =
              line.variantName && line.variantName !== line.productName
                ? `${line.productName} · ${line.variantName}`
                : line.productName;
            const deltaFromInitial =
              isEditMode && line.initialQuantity !== undefined
                ? line.quantity - line.initialQuantity
                : null;

            return (
              <div
                key={line.localKey}
                className="flex flex-wrap items-start gap-3 rounded-lg border bg-card p-3"
              >
                <div className="flex min-w-[220px] flex-1 items-start gap-3">
                  <EntityThumbnail
                    src={line.imageUrl}
                    alt={displayLabel}
                    size="sm"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="truncate text-sm font-medium text-foreground">
                      {displayLabel}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span translate="no" className="font-mono">
                        {line.sku}
                      </span>
                      <span className="tabular-nums">
                        {t("line.currentStock", { count: line.currentOnHand })}
                      </span>
                      {line.consumedQuantity > 0 ? (
                        <Badge
                          variant="secondary"
                          className="px-1.5 py-0 text-[11px] tabular-nums"
                        >
                          {t("line.consumedHint", {
                            consumed: line.consumedQuantity,
                            remaining: line.remainingQuantity,
                          })}
                        </Badge>
                      ) : null}
                      {deltaFromInitial !== null && deltaFromInitial !== 0 ? (
                        <Badge
                          variant="outline"
                          className={cn(
                            "px-1.5 py-0 text-[11px] tabular-nums",
                            deltaFromInitial > 0
                              ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                              : "border-amber-500/40 text-amber-700 dark:text-amber-300",
                          )}
                        >
                          {deltaFromInitial > 0
                            ? `+${deltaFromInitial}`
                            : deltaFromInitial}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor={`delivery-line-qty-${line.localKey}`}
                      className="block text-[11px] font-medium text-muted-foreground"
                    >
                      {t("line.quantity")}
                    </label>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="size-8"
                        aria-label={t("line.decreaseQtyAria", {
                          name: displayLabel,
                        })}
                        disabled={disabled || line.quantity <= minQty}
                        onClick={() =>
                          updateLine(line.localKey, {
                            quantity: Math.max(minQty, line.quantity - 1),
                          })
                        }
                      >
                        <Minus aria-hidden="true" className="size-3.5" />
                      </Button>
                      <Input
                        id={`delivery-line-qty-${line.localKey}`}
                        type="number"
                        min={minQty}
                        value={line.quantity}
                        disabled={disabled}
                        aria-label={t("line.quantityAria", {
                          name: displayLabel,
                          sku: line.sku,
                        })}
                        onChange={(event) => {
                          const parsed = Number.parseInt(
                            event.target.value,
                            10,
                          );
                          updateLine(line.localKey, {
                            quantity: Number.isFinite(parsed)
                              ? Math.max(minQty, parsed)
                              : minQty,
                          });
                        }}
                        className="h-8 w-16 text-center text-sm tabular-nums"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="size-8"
                        aria-label={t("line.increaseQtyAria", {
                          name: displayLabel,
                        })}
                        disabled={disabled}
                        onClick={() =>
                          updateLine(line.localKey, {
                            quantity: line.quantity + 1,
                          })
                        }
                      >
                        <Plus aria-hidden="true" className="size-3.5" />
                      </Button>
                    </div>
                    {line.consumedQuantity > 0 ? (
                      <span className="block text-[11px] text-muted-foreground tabular-nums">
                        {t("line.minConsumedHint", { min: minQty })}
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={`delivery-line-expiry-${line.localKey}`}
                      className="block text-[11px] font-medium text-muted-foreground"
                    >
                      {t("line.expiryDate")}
                    </label>
                    <div className="flex items-center gap-1">
                      <Input
                        id={`delivery-line-expiry-${line.localKey}`}
                        type="date"
                        value={line.expiresAt}
                        disabled={disabled}
                        aria-label={t("line.expiryAria", {
                          name: displayLabel,
                          sku: line.sku,
                        })}
                        onChange={(event) =>
                          updateLine(line.localKey, {
                            expiresAt: event.target.value,
                          })
                        }
                        className="h-8 w-36 text-xs"
                      />
                      {line.expiresAt ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground"
                          disabled={disabled}
                          aria-label={t("line.clearExpiryAria", {
                            name: displayLabel,
                          })}
                          onClick={() =>
                            updateLine(line.localKey, { expiresAt: "" })
                          }
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={`delivery-line-price-${line.localKey}`}
                      className="block text-[11px] font-medium text-muted-foreground"
                    >
                      {t("line.unitPrice", { currency: line.currency })}
                    </label>
                    <Input
                      id={`delivery-line-price-${line.localKey}`}
                      type="text"
                      inputMode="decimal"
                      value={line.unitPurchasePriceGross}
                      disabled={disabled}
                      aria-label={t("line.unitPriceAria", {
                        name: displayLabel,
                        sku: line.sku,
                        currency: line.currency,
                      })}
                      onChange={(event) =>
                        updateLine(line.localKey, {
                          unitPurchasePriceGross: event.target.value,
                        })
                      }
                      placeholder="0.00"
                      className={cn(
                        "h-8 w-24 text-right text-xs tabular-nums",
                        parsedPrice === "invalid" && "border-destructive",
                      )}
                    />
                  </div>

                  <div className="w-24 space-y-1 text-right">
                    <span className="block text-[11px] font-medium text-muted-foreground">
                      {t("line.subtotal")}
                    </span>
                    <div className="flex h-8 items-center justify-end text-xs font-medium tabular-nums">
                      {lineSubtotal !== null
                        ? formatMoney(lineSubtotal, line.currency, locale)
                        : "—"}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 pb-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground"
                      title={t("line.duplicateForExpiry")}
                      aria-label={t("line.duplicateForExpiry")}
                      disabled={isLocked}
                      onClick={() => handleDuplicateLine(line)}
                    >
                      <CalendarPlus aria-hidden="true" className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground hover:text-destructive"
                      title={
                        isRemoveBlocked
                          ? t("line.removeDisabledConsumed", {
                              count: line.consumedQuantity,
                            })
                          : t("line.removeLine")
                      }
                      aria-label={t("line.removeLine")}
                      disabled={disabled || isRemoveBlocked}
                      onClick={() => handleRemoveLine(line)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs font-medium tabular-nums">
            <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
              <span>{t("summary.lines", { count: value.length })}</span>
              <span className="text-foreground">
                {t("summary.totalUnits", { count: totalUnits })}
              </span>
            </div>
            {draftTotal ? (
              <span className="text-foreground">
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
        </div>
      )}
    </div>
  );
}
