"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  ProductStatus,
  ProductStockStatus,
  ProductVariantKind,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import {
  EntityPickerDialogShell,
  EntityPickerRow,
  useDebouncedValue,
} from "@/components/openbase/entity-picker-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useInfiniteProducts } from "@/hooks/use-catalog-queries";
import { cn } from "@/lib/utils";

export interface BrowseStoragePickerDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly remainingCapacity: number;
  readonly existingVariantIds?: ReadonlySet<string>;
  readonly onAddVariants: (
    entries: readonly {
      readonly product: ProductSummary;
      readonly variant: ProductVariant;
    }[],
  ) => void;
}

export function BrowseStoragePickerDialog({
  open,
  onOpenChange,
  remainingCapacity,
  existingVariantIds,
  onAddVariants,
}: BrowseStoragePickerDialogProps) {
  const t = useTranslations("deliveries");
  const tEntity = useTranslations("entityPicker");
  const tCommon = useTranslations("common");

  const [pickerSearch, setPickerSearch] = useState("");
  const debouncedPickerSearch = useDebouncedValue(pickerSearch.trim(), 250);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [selected, setSelected] = useState<
    ReadonlyMap<
      string,
      { readonly product: ProductSummary; readonly variant: ProductVariant }
    >
  >(() => new Map());

  const query = useInfiniteProducts(
    {
      status: ProductStatus.ACTIVE,
      kind: ProductVariantKind.STANDARD,
      stockStatus: lowStockOnly ? ProductStockStatus.LOW_STOCK : undefined,
      search: debouncedPickerSearch || undefined,
      limit: 20,
    },
    open,
  );

  const flatVariants = useMemo(() => {
    const pages = query.data?.pages ?? [];
    const seen = new Set<string>();
    const items: Array<{
      readonly product: ProductSummary;
      readonly variant: ProductVariant;
    }> = [];
    for (const page of pages) {
      for (const product of page.data) {
        for (const variant of product.variants) {
          if (variant.kind === ProductVariantKind.BUNDLE) continue;
          if (seen.has(variant.id)) continue;
          seen.add(variant.id);
          items.push({ product, variant });
        }
      }
    }
    return items;
  }, [query.data]);

  const toggleVariant = (product: ProductSummary, variant: ProductVariant) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(variant.id)) {
        next.delete(variant.id);
      } else if (next.size < remainingCapacity) {
        next.set(variant.id, { product, variant });
      }
      return next;
    });
  };

  const handleConfirm = () => {
    if (selected.size === 0) return;
    onAddVariants(Array.from(selected.values()));
    setSelected(new Map());
    setPickerSearch("");
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setSelected(new Map());
          setPickerSearch("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <EntityPickerDialogShell
          title={t("picker.title")}
          description={t("picker.description")}
          searchValue={pickerSearch}
          onSearchChange={setPickerSearch}
          searchPlaceholder={t("picker.searchPlaceholder")}
          clearSearchLabel={tEntity("clearSearch")}
          resetScrollKey={`${debouncedPickerSearch}:${lowStockOnly}`}
          itemCount={flatVariants.length}
          isInitialLoading={query.isLoading}
          isInitialError={query.isError && !query.isFetchNextPageError}
          initialError={query.error}
          onRetryInitial={() => void query.refetch()}
          hasNextPage={Boolean(query.hasNextPage)}
          isFetchingNextPage={query.isFetchingNextPage}
          isFetchNextPageError={query.isFetchNextPageError}
          onLoadMore={() => void query.fetchNextPage()}
          loadingLabel={tEntity("loading")}
          loadingMoreLabel={tEntity("loadingMore")}
          loadMoreLabel={tEntity("loadMore")}
          retryLabel={tCommon("retry")}
          endOfResultsLabel={tEntity("endOfResults", {
            count: flatVariants.length,
          })}
          nextPageErrorLabel={tEntity("nextPageError")}
          errorTitle={t("picker.loadErrorTitle")}
          emptyState={t("picker.empty")}
          filters={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant={!lowStockOnly ? "default" : "outline"}
                  onClick={() => setLowStockOnly(false)}
                >
                  {t("picker.allStockFilter")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={lowStockOnly ? "default" : "outline"}
                  onClick={() => setLowStockOnly(true)}
                >
                  {t("picker.lowStockFilter")}
                </Button>
              </div>
              {remainingCapacity <= 0 ? (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  {t("picker.limitReached")}
                </span>
              ) : null}
            </div>
          }
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={selected.size === 0}
                onClick={handleConfirm}
              >
                {t("picker.addSelected", { count: selected.size })}
              </Button>
            </div>
          }
        >
          {flatVariants.map(({ product, variant }) => {
            const isChecked = selected.has(variant.id);
            const displayTitle =
              variant.name && variant.name !== product.name
                ? `${product.name} · ${variant.name}`
                : product.name;
            return (
              <EntityPickerRow
                key={variant.id}
                selected={isChecked}
                disabled={!isChecked && selected.size >= remainingCapacity}
                leadingControl={
                  <Checkbox
                    checked={isChecked}
                    onCheckedChange={() => toggleVariant(product, variant)}
                    aria-label={displayTitle}
                  />
                }
                thumbnail={
                  <EntityThumbnail
                    src={variant.imageUrl ?? product.imageUrl}
                    alt={displayTitle}
                    size="sm"
                  />
                }
                title={displayTitle}
                meta={
                  <>
                    <span translate="no" className="font-mono">
                      {variant.sku}
                    </span>
                    {variant.ean ? (
                      <span translate="no" className="font-mono">
                        {variant.ean}
                      </span>
                    ) : null}
                    {existingVariantIds?.has(variant.id) ? (
                      <Badge
                        variant="secondary"
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {t("picker.alreadyInDelivery")}
                      </Badge>
                    ) : null}
                  </>
                }
                trailingPrimary={
                  <span
                    className={cn(
                      "text-xs font-medium",
                      variant.totalSellable <= 0 && "text-destructive",
                    )}
                  >
                    {t("picker.stockLabel", { count: variant.totalSellable })}
                  </span>
                }
              />
            );
          })}
        </EntityPickerDialogShell>
      </DialogContent>
    </Dialog>
  );
}
