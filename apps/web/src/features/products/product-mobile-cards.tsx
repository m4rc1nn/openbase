"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { OnChangeFn, RowSelectionState } from "@tanstack/react-table";
import type { ProductSummary } from "@openbase/contracts";
import { ArrowUpRight, ChevronDown, ChevronRight, Layers } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { prefetchProductDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { summarizeProductExpiry } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";
import { summarizeProductPrices, summarizeProductStock } from "./price-summary";

export interface ProductMobileCardsProps {
  readonly products: readonly ProductSummary[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly expandedProductId: string | null;
  readonly onToggleExpand: (productId: string) => void;
  readonly renderExpandedRow?: (product: ProductSummary) => ReactNode;
}

export function ProductMobileCards({
  products,
  rowSelection,
  onRowSelectionChange,
  expandedProductId,
  onToggleExpand,
  renderExpandedRow,
}: ProductMobileCardsProps) {
  const t = useTranslations("products");
  const tBundles = useTranslations("bundles");
  const tOrders = useTranslations("orders");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const selectedCount = products.reduce(
    (count, product) => count + (rowSelection[product.id] ? 1 : 0),
    0,
  );
  const allSelected = products.length > 0 && selectedCount === products.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const handleToggleAll = (checked: boolean) => {
    if (checked) {
      const next: RowSelectionState = {};
      for (const product of products) {
        next[product.id] = true;
      }
      onRowSelectionChange(next);
    } else {
      onRowSelectionChange({});
    }
  };

  const handleToggleOne = (id: string, checked: boolean) => {
    onRowSelectionChange((prev) => {
      if (checked) {
        return { ...prev, [id]: true };
      }
      return Object.fromEntries(
        Object.entries(prev).filter(([key]) => key !== id),
      );
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 px-1">
        <Checkbox
          checked={allSelected}
          indeterminate={someSelected}
          onCheckedChange={(checked) => handleToggleAll(checked === true)}
          aria-label={tTable("selectAllVisible")}
        />
        <span className="text-xs text-muted-foreground">
          {tTable("selectAllVisible")} ({products.length})
        </span>
      </div>

      <div className="space-y-3">
        {products.map((product) => {
          const isSelected = Boolean(rowSelection[product.id]);
          const isExpanded = expandedProductId === product.id;
          const primary = product.variants[0];
          const stock = summarizeProductStock(product.variants);
          const prices = summarizeProductPrices(product.variants, locale);
          const expirySummary = summarizeProductExpiry(product.variants);
          const detailHref = `/products/${encodeURIComponent(product.id)}`;

          const distinctBundleIds = new Set<string>();
          let fallbackMaxBundles = 0;
          for (const variant of product.variants) {
            if (variant.usedInBundles && variant.usedInBundles.length > 0) {
              for (const bundle of variant.usedInBundles) {
                distinctBundleIds.add(bundle.productId);
              }
            } else if (variant.usedInBundlesCount > fallbackMaxBundles) {
              fallbackMaxBundles = variant.usedInBundlesCount;
            }
          }
          const setsCount =
            distinctBundleIds.size > 0
              ? distinctBundleIds.size
              : fallbackMaxBundles;

          return (
            <article
              key={product.id}
              className={cn(
                "overflow-hidden rounded-xl border bg-card shadow-xs transition-colors",
                isSelected
                  ? "border-primary/70 ring-1 ring-primary/25"
                  : "border-border",
              )}
            >
              <div className="flex items-start gap-2.5 border-b border-border/70 bg-muted/25 px-3.5 py-3">
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    handleToggleOne(product.id, checked === true)
                  }
                  aria-label={tTable("selectRow", { label: product.name })}
                  className="mt-1 shrink-0"
                />
                <EntityThumbnail
                  src={product.imageUrl ?? primary?.imageUrl}
                  alt={product.name}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <Link
                    href={detailHref}
                    onFocus={() =>
                      prefetchProductDetail(queryClient, product.id)
                    }
                    className="line-clamp-2 text-sm leading-snug font-semibold text-foreground hover:underline"
                  >
                    {product.name}
                  </Link>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge
                      label={t(`status.${product.status}`)}
                      tone={mapProductStatusTone(product.status)}
                    />
                    <Badge
                      variant="outline"
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {t("table.variantCount", {
                        count: product.variants.length,
                      })}
                    </Badge>
                    {setsCount > 0 ? (
                      <Badge
                        variant="secondary"
                        className="gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] font-medium text-violet-800 dark:text-violet-200"
                      >
                        <Layers aria-hidden="true" className="size-2.5" />
                        <span>
                          {tBundles("usedInSetsLink", { count: setsCount })}
                        </span>
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 px-3.5 py-3 text-xs tabular-nums">
                <div className="grid grid-cols-2 gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.sellable")}
                    </div>
                    <div
                      className={cn(
                        "text-sm font-semibold",
                        stock.sellable <= 0
                          ? "text-destructive"
                          : "text-foreground",
                      )}
                    >
                      {t("variantsTable.sellableCount", {
                        count: stock.sellable,
                      })}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("variantsTable.stockBreakdown", {
                        onHand: stock.onHand,
                        reserved: stock.reserved,
                      })}
                    </div>
                  </div>

                  <div className="min-w-0 space-y-0.5 border-l border-border/70 pl-3">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.price")}
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {prices.length > 0
                        ? prices.map((p) => p.formatted).join(" · ")
                        : "—"}
                    </div>
                  </div>
                </div>

                {expirySummary.nearestExpiresAt ? (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <ExpiryBadge
                      expiresAt={expirySummary.nearestExpiresAt}
                      quantity={
                        expirySummary.nearExpiryQuantity > 0
                          ? expirySummary.nearExpiryQuantity
                          : undefined
                      }
                      onlyWhenUrgent
                    />
                  </div>
                ) : null}
              </div>

              <div className="flex items-center gap-2 border-t border-border/70 px-3.5 py-2.5">
                {renderExpandedRow ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 flex-1 gap-1.5"
                    aria-expanded={isExpanded}
                    onClick={() => onToggleExpand(product.id)}
                  >
                    {isExpanded ? (
                      <ChevronDown aria-hidden="true" className="size-3.5" />
                    ) : (
                      <ChevronRight aria-hidden="true" className="size-3.5" />
                    )}
                    <span>
                      {t("table.variantCount", {
                        count: product.variants.length,
                      })}
                    </span>
                  </Button>
                ) : null}
                <Link
                  href={detailHref}
                  onFocus={() => prefetchProductDetail(queryClient, product.id)}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-9 shrink-0 gap-1 px-3",
                    !renderExpandedRow && "flex-1",
                  )}
                >
                  <span>{tOrders("table.detailsShort")}</span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </Link>
              </div>

              {isExpanded && renderExpandedRow ? (
                <div className="border-t border-border/70 bg-muted/15">
                  {renderExpandedRow(product)}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
