"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Layers, Minus, Plus, Search, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  ProductStatus,
  ProductVariantKind,
  type BundleComponentSummary,
} from "@openbase/contracts";
import { analyzeBundleAvailability } from "./bundle-stock-badge";
import { useFeatureFlags } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/components/openbase/entity-picker-dialog";
import { useInfiniteProducts } from "@/hooks/use-catalog-queries";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";

export const MAX_BUNDLE_COMPONENTS = 50;

export interface BundleComponentDraft {
  readonly componentVariantId: string;
  readonly productId: string;
  readonly productName: string;
  readonly variantName: string;
  readonly sku: string;
  readonly imageUrl: string | null;
  readonly quantity: number;
  readonly sellableStock: number;
  readonly weightGrams: number | null;
  readonly purchasePriceGross: string | null;
  readonly currency: string;
}

export function bundleSummaryToDraft(
  summary: BundleComponentSummary,
): BundleComponentDraft {
  return {
    componentVariantId: summary.componentVariantId,
    productId: summary.productId,
    productName: summary.productName,
    variantName: summary.variantName,
    sku: summary.sku,
    imageUrl: summary.imageUrl,
    quantity: summary.quantity,
    sellableStock: summary.sellableStock,
    weightGrams: summary.weightGrams,
    purchasePriceGross: summary.purchasePriceGross,
    currency: summary.currency,
  };
}

export interface BundleComponentsEditorProps {
  readonly value: readonly BundleComponentDraft[];
  readonly onChange: (next: readonly BundleComponentDraft[]) => void;
  readonly excludeVariantId?: string;
  readonly errorText?: string | null;
  readonly hideSummary?: boolean;
  readonly collapsibleSearch?: boolean;
}

export function BundleComponentsEditor({
  value,
  onChange,
  excludeVariantId,
  errorText,
  hideSummary = false,
  collapsibleSearch = false,
}: BundleComponentsEditorProps) {
  const t = useTranslations("bundles");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { purchaseCost: purchaseCostEnabled } = useFeatureFlags();
  const isAtComponentLimit = value.length >= MAX_BUNDLE_COMPONENTS;

  const [search, setSearch] = useState("");
  const [qtyDrafts, setQtyDrafts] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const showCandidates = !collapsibleSearch || search.trim().length > 0;

  const productsQuery = useInfiniteProducts(
    {
      status: ProductStatus.ACTIVE,
      kind: ProductVariantKind.STANDARD,
      search: debouncedSearch || undefined,
      limit: 15,
    },
    showCandidates,
  );

  const selectedIds = useMemo(
    () => new Set(value.map((item) => item.componentVariantId)),
    [value],
  );

  const availableCandidates = useMemo(() => {
    const pages = productsQuery.data?.pages ?? [];
    const results: BundleComponentDraft[] = [];
    const seen = new Set<string>();
    for (const page of pages) {
      for (const product of page.data) {
        for (const variant of product.variants) {
          if (variant.kind === ProductVariantKind.BUNDLE) {
            continue;
          }
          if (variant.id === excludeVariantId || selectedIds.has(variant.id)) {
            continue;
          }
          if (seen.has(variant.id)) {
            continue;
          }
          seen.add(variant.id);
          results.push({
            componentVariantId: variant.id,
            productId: product.id,
            productName: product.name,
            variantName: variant.name,
            sku: variant.sku,
            imageUrl: variant.imageUrl ?? product.imageUrl ?? null,
            quantity: 1,
            sellableStock: variant.totalSellable,
            weightGrams: variant.weightGrams,
            purchasePriceGross: variant.purchasePriceGross,
            currency: variant.currency,
          });
        }
      }
    }
    return results;
  }, [excludeVariantId, productsQuery.data, selectedIds]);

  const analysis = useMemo(() => analyzeBundleAvailability(value), [value]);

  const totalWeightGrams = useMemo(() => {
    let total = 0;
    let hasAny = false;
    for (const item of value) {
      if (item.weightGrams !== null && item.weightGrams > 0) {
        hasAny = true;
        total += item.weightGrams * item.quantity;
      }
    }
    return hasAny ? total : null;
  }, [value]);

  const totalPurchaseCost = useMemo(() => {
    if (!purchaseCostEnabled || value.length === 0) {
      return null;
    }
    let cents = 0;
    let sharedCurrency: string | null = null;
    for (const item of value) {
      if (item.purchasePriceGross === null) {
        return null;
      }
      const parsed = Number(item.purchasePriceGross);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return null;
      }
      const curr = item.currency.toUpperCase();
      if (sharedCurrency === null) {
        sharedCurrency = curr;
      } else if (sharedCurrency !== curr) {
        return null;
      }
      cents += Math.round(parsed * 100) * item.quantity;
    }
    if (!sharedCurrency) {
      return null;
    }
    return { amount: (cents / 100).toFixed(2), currency: sharedCurrency };
  }, [purchaseCostEnabled, value]);

  const handleAdd = (candidate: BundleComponentDraft) => {
    if (value.length >= MAX_BUNDLE_COMPONENTS) {
      return;
    }
    onChange([...value, candidate]);
    setSearch("");
  };

  const handleQuantityDraftChange = (variantId: string, raw: string) => {
    if (!/^\d*$/.test(raw)) return;
    setQtyDrafts((prev) => ({ ...prev, [variantId]: raw }));
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      onChange(
        value.map((item) =>
          item.componentVariantId === variantId
            ? { ...item, quantity: Math.min(10_000, parsed) }
            : item,
        ),
      );
    }
  };

  const handleQuantityBlur = (variantId: string) => {
    const raw = qtyDrafts[variantId];
    if (raw !== undefined) {
      const parsed = Number.parseInt(raw, 10);
      const clamped = Number.isFinite(parsed)
        ? Math.max(1, Math.min(10_000, parsed))
        : 1;
      onChange(
        value.map((item) =>
          item.componentVariantId === variantId
            ? { ...item, quantity: clamped }
            : item,
        ),
      );
      setQtyDrafts((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([key]) => key !== variantId),
        ),
      );
    }
  };

  const handleStepQuantity = (variantId: string, delta: number) => {
    onChange(
      value.map((item) =>
        item.componentVariantId === variantId
          ? {
              ...item,
              quantity: Math.max(1, Math.min(10_000, item.quantity + delta)),
            }
          : item,
      ),
    );
  };

  const handleRemove = (variantId: string) => {
    onChange(value.filter((item) => item.componentVariantId !== variantId));
  };

  return (
    <div className="space-y-4">
      {hideSummary ? null : (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3",
            value.length === 0
              ? "border-dashed bg-muted/20"
              : analysis.isOutOfStock
                ? "border-destructive/40 bg-destructive/5"
                : "border-violet-500/30 bg-violet-500/5",
          )}
        >
          <div className="flex items-center gap-2.5">
            <Layers
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                analysis.isOutOfStock
                  ? "text-destructive"
                  : "text-violet-700 dark:text-violet-300",
              )}
            />
            <div>
              <p className="text-sm font-semibold text-foreground tabular-nums">
                {t("summaryAvailable", { count: analysis.sellable })}
              </p>
              {value.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t("emptyHint")}
                </p>
              ) : analysis.isOutOfStock && analysis.bottleneck ? (
                <p className="text-xs text-destructive">
                  {t("outOfStockHint", {
                    name: analysis.bottleneck.productName,
                    stock: analysis.bottleneck.sellableStock,
                  })}
                </p>
              ) : analysis.hasStrictBottleneck && analysis.bottleneck ? (
                <p className="text-xs text-muted-foreground">
                  {t("limitedBy", {
                    name: analysis.bottleneck.productName,
                    stock: analysis.bottleneck.sellableStock,
                  })}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            {totalWeightGrams !== null ? (
              <Badge variant="outline">
                {t("summaryWeight", { grams: totalWeightGrams })}
              </Badge>
            ) : null}
            {totalPurchaseCost ? (
              <Badge variant="outline">
                {t("summaryCost", {
                  cost: formatMoney(
                    totalPurchaseCost.amount,
                    totalPurchaseCost.currency,
                    locale,
                  ),
                })}
              </Badge>
            ) : null}
          </div>
        </div>
      )}

      {value.length > 0 ? (
        <ul className="space-y-2">
          {value.map((item) => {
            const availableSets = Math.floor(
              Math.max(0, item.sellableStock) / Math.max(1, item.quantity),
            );
            const isZeroStockRow = availableSets === 0;
            const isStrictLimitingRow =
              analysis.hasStrictBottleneck &&
              analysis.limitingVariantIds.has(item.componentVariantId);
            return (
              <li
                key={item.componentVariantId}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3",
                  isZeroStockRow && "border-destructive/40 bg-destructive/5",
                )}
              >
                <div className="flex min-w-0 basis-full items-center gap-3 sm:min-w-[240px] sm:basis-auto sm:flex-1">
                  <EntityThumbnail
                    src={item.imageUrl}
                    alt={item.productName}
                    size="sm"
                    className="shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        href={`/products/${encodeURIComponent(item.productId)}`}
                        title={item.productName}
                        className="truncate text-sm font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        {item.productName}
                      </Link>
                      {item.variantName !== item.productName ? (
                        <span className="shrink-0 truncate text-xs text-muted-foreground">
                          {item.variantName}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
                      <span translate="no" className="truncate font-mono">
                        {item.sku}
                      </span>
                      <span className="whitespace-nowrap">
                        {t("componentStock", {
                          stock: item.sellableStock,
                          sets: availableSets,
                        })}
                      </span>
                      {isZeroStockRow ? (
                        <Badge
                          variant="destructive"
                          className="shrink-0 whitespace-nowrap text-[10px]"
                        >
                          {t("outOfStockBadge")}
                        </Badge>
                      ) : isStrictLimitingRow ? (
                        <Badge
                          variant="secondary"
                          className="shrink-0 whitespace-nowrap text-[10px]"
                        >
                          {t("bottleneckBadge")}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8"
                    disabled={item.quantity <= 1}
                    aria-label={t("decreaseQtyAria", {
                      name: item.productName,
                    })}
                    onClick={() =>
                      handleStepQuantity(item.componentVariantId, -1)
                    }
                  >
                    <Minus aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Input
                    type="text"
                    inputMode="numeric"
                    aria-label={t("qtyPerSetAria", {
                      name: item.productName,
                    })}
                    value={
                      qtyDrafts[item.componentVariantId] ??
                      String(item.quantity)
                    }
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      handleQuantityDraftChange(
                        item.componentVariantId,
                        e.target.value,
                      )
                    }
                    onBlur={() => handleQuantityBlur(item.componentVariantId)}
                    className="h-8 w-14 text-center tabular-nums"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8"
                    disabled={item.quantity >= 10000}
                    aria-label={t("increaseQtyAria", {
                      name: item.productName,
                    })}
                    onClick={() =>
                      handleStepQuantity(item.componentVariantId, 1)
                    }
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    aria-label={t("removeComponentAria", {
                      name: item.productName,
                    })}
                    onClick={() => handleRemove(item.componentVariantId)}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="space-y-2 rounded-lg border bg-muted/15 p-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchComponentsPlaceholder")}
            aria-label={t("searchComponentsPlaceholder")}
            className="pl-8"
          />
        </div>

        {isAtComponentLimit ? (
          <p
            role="status"
            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-900 dark:text-amber-200"
          >
            {t("maxComponentsReached")}
          </p>
        ) : null}

        {!showCandidates ? null : productsQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">
            {t("loadingProducts")}
          </p>
        ) : productsQuery.isError && !productsQuery.isFetchNextPageError ? (
          <ProblemAlert
            title={t("loadComponentsErrorTitle")}
            error={productsQuery.error}
            action={
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void productsQuery.refetch()}
              >
                {tCommon("retry")}
              </Button>
            }
          />
        ) : availableCandidates.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("noMatchingComponents")}
          </p>
        ) : (
          <div className="space-y-2">
            <ul className="max-h-52 space-y-1 overflow-y-auto pr-1">
              {availableCandidates.map((candidate) => (
                <li key={candidate.componentVariantId}>
                  <button
                    type="button"
                    disabled={isAtComponentLimit}
                    onClick={() => handleAdd(candidate)}
                    className="flex w-full items-center justify-between gap-3 rounded-md border border-transparent px-2.5 py-2 text-left text-xs transition-colors hover:border-border hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <EntityThumbnail
                        src={candidate.imageUrl}
                        alt={candidate.productName}
                        size="sm"
                        className="shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          title={candidate.productName}
                          className="truncate font-medium text-foreground"
                        >
                          {candidate.productName}
                        </p>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {candidate.sku}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap tabular-nums">
                      <span className="text-muted-foreground">
                        {t("stockShort", { count: candidate.sellableStock })}
                      </span>
                      <Plus aria-hidden="true" className="size-3.5" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>

            {productsQuery.isFetchNextPageError ? (
              <ProblemAlert
                title={t("loadComponentsErrorTitle")}
                error={productsQuery.error}
                action={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void productsQuery.fetchNextPage()}
                  >
                    {tCommon("retry")}
                  </Button>
                }
              />
            ) : null}

            {productsQuery.hasNextPage ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                disabled={productsQuery.isFetchingNextPage}
                onClick={() => void productsQuery.fetchNextPage()}
              >
                {productsQuery.isFetchingNextPage
                  ? t("loadingMoreComponents")
                  : t("loadMoreComponents")}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {errorText ? (
        <p role="alert" className="text-xs text-destructive">
          {errorText}
        </p>
      ) : null}
    </div>
  );
}
