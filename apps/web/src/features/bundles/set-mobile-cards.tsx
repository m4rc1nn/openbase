"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { OnChangeFn, RowSelectionState } from "@tanstack/react-table";
import {
  ProductStatus,
  ProductVariantKind,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { SetThumbnail } from "@/components/openbase/set-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatMoney } from "@/lib/formatters";
import { prefetchProductDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

interface SetVariantRow {
  readonly id: string;
  readonly product: ProductSummary;
  readonly variant: ProductVariant;
}

function buildSetHref(
  product: ProductSummary,
  variant: ProductVariant,
): string {
  const base = `/sets/${encodeURIComponent(product.id)}`;
  if (product.variants.length > 1) {
    return `${base}?variantId=${encodeURIComponent(variant.id)}`;
  }
  return base;
}

export interface SetMobileCardsProps {
  readonly sets: readonly ProductSummary[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange?: OnChangeFn<RowSelectionState>;
  readonly onToggleArchive: (setProduct: ProductSummary) => void;
  readonly onDelete: (setProduct: ProductSummary) => void;
}

export function SetMobileCards({
  sets,
  rowSelection,
  onRowSelectionChange,
  onToggleArchive,
  onDelete,
}: SetMobileCardsProps) {
  const t = useTranslations("bundles");
  const tProducts = useTranslations("products");
  const tOrders = useTranslations("orders");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const rows: SetVariantRow[] = [];
  for (const product of sets) {
    for (const variant of product.variants) {
      if (variant.kind === ProductVariantKind.BUNDLE) {
        rows.push({ id: variant.id, product, variant });
      }
    }
  }

  const selectedCount = rows.reduce(
    (count, row) => count + (rowSelection[row.id] ? 1 : 0),
    0,
  );
  const allSelected = rows.length > 0 && selectedCount === rows.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const handleToggleAll = (checked: boolean) => {
    if (!onRowSelectionChange) return;
    if (checked) {
      const next: RowSelectionState = {};
      for (const row of rows) {
        next[row.id] = true;
      }
      onRowSelectionChange(next);
    } else {
      onRowSelectionChange({});
    }
  };

  const handleToggleOne = (id: string, checked: boolean) => {
    if (!onRowSelectionChange) return;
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
      {onRowSelectionChange ? (
        <div className="flex items-center gap-2 px-1">
          <Checkbox
            checked={allSelected}
            indeterminate={someSelected}
            onCheckedChange={(checked) => handleToggleAll(checked === true)}
            aria-label={tTable("selectAllVisible")}
          />
          <span className="text-xs text-muted-foreground">
            {tTable("selectAllVisible")} ({rows.length})
          </span>
        </div>
      ) : null}

      <div className="space-y-3">
        {rows.map(({ id, product, variant }) => {
          const isSelected = Boolean(rowSelection[id]);
          const isArchived = product.status === ProductStatus.ARCHIVED;
          const totalListings = product.variants.reduce(
            (sum, v) => sum + v.listingsCount,
            0,
          );
          const editHref = buildSetHref(product, variant);
          const components = variant.bundleComponents ?? [];
          const available = variant.totalSellable;

          return (
            <article
              key={id}
              className={cn(
                "overflow-hidden rounded-xl border bg-card shadow-xs transition-colors",
                isSelected
                  ? "border-primary/70 ring-1 ring-primary/25"
                  : "border-border",
              )}
            >
              <div className="flex items-start gap-2.5 border-b border-border/70 bg-muted/25 px-3.5 py-3">
                {onRowSelectionChange ? (
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(checked) =>
                      handleToggleOne(id, checked === true)
                    }
                    aria-label={tTable("selectRow", { label: product.name })}
                    className="mt-1 shrink-0"
                  />
                ) : null}
                <SetThumbnail
                  images={components.map((c) => c.imageUrl)}
                  fallbackSrc={variant.imageUrl ?? product.imageUrl}
                  alt={product.name}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <Link
                      href={editHref}
                      onFocus={() =>
                        prefetchProductDetail(queryClient, product.id)
                      }
                      className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-semibold text-foreground hover:underline"
                    >
                      {product.name}
                    </Link>
                    <StatusBadge
                      label={tProducts(`status.${product.status}`)}
                      tone={mapProductStatusTone(product.status)}
                    />
                  </div>
                  <div
                    translate="no"
                    className="break-all font-mono text-[11px] text-muted-foreground"
                  >
                    {variant.sku}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 px-3.5 py-3 text-xs tabular-nums">
                {components.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {components.slice(0, 3).map((comp) => (
                      <Badge
                        key={comp.componentVariantId}
                        variant="secondary"
                        className="max-w-full truncate font-normal"
                      >
                        {comp.quantity}x {comp.productName}
                      </Badge>
                    ))}
                    {components.length > 3 ? (
                      <Badge variant="outline" className="font-normal">
                        +{components.length - 3}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.available")}
                    </div>
                    <div
                      className={cn(
                        "text-sm font-semibold",
                        available <= 0 ? "text-destructive" : "text-foreground",
                      )}
                    >
                      {available}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5 border-l border-border/70 pl-3">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.price")}
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {formatMoney(
                        variant.priceGross,
                        variant.currency,
                        locale,
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 border-t border-border/70 px-3.5 py-2.5">
                <Link
                  href={editHref}
                  onFocus={() => prefetchProductDetail(queryClient, product.id)}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-9 flex-1 gap-1.5",
                  )}
                >
                  <span>{tOrders("table.detailsShort")}</span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={tTable("rowActionsLabel", {
                          label: product.name,
                        })}
                      />
                    }
                  >
                    <MoreHorizontal aria-hidden="true" className="size-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    <DropdownMenuItem onClick={() => onToggleArchive(product)}>
                      {isArchived ? (
                        <ArchiveRestore aria-hidden="true" className="size-4" />
                      ) : (
                        <Archive aria-hidden="true" className="size-4" />
                      )}
                      <span>
                        {isArchived ? t("restoreSet") : t("archiveSet")}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={totalListings > 0}
                      onClick={() => onDelete(product)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                      <span>{t("deleteSet")}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
