"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { OnChangeFn, RowSelectionState } from "@tanstack/react-table";
import type { StorageVariantRow } from "@openbase/contracts";
import {
  AlertTriangle,
  ArrowUpRight,
  Copy,
  Layers,
  Link2,
  MoreHorizontal,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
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
import { prefetchProductDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { ExpiryBadge } from "./expiry-badge";
import { getDeleteVariantDisabledReason } from "./product-delete-dialogs";

export interface StorageVariantMobileCardsProps {
  readonly variants: readonly StorageVariantRow[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly onAdjustStock: (row: StorageVariantRow) => void;
  readonly onConnectOffer: (row: StorageVariantRow) => void;
  readonly onDuplicateVariant?: (row: StorageVariantRow) => void;
  readonly onDeleteVariant?: (row: StorageVariantRow) => void;
}

export function StorageVariantMobileCards({
  variants,
  rowSelection,
  onRowSelectionChange,
  onAdjustStock,
  onConnectOffer,
  onDuplicateVariant,
  onDeleteVariant,
}: StorageVariantMobileCardsProps) {
  const t = useTranslations("products");
  const tExpanded = useTranslations("products.expandedRow");
  const tBundles = useTranslations("bundles");
  const tOrders = useTranslations("orders");
  const tTable = useTranslations("dataTable");
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));

  const selectedCount = variants.reduce(
    (count, row) => count + (rowSelection[row.id] ? 1 : 0),
    0,
  );
  const allSelected = variants.length > 0 && selectedCount === variants.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const handleToggleAll = (checked: boolean) => {
    if (checked) {
      const next: RowSelectionState = {};
      for (const row of variants) {
        next[row.id] = true;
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
          {tTable("selectAllVisible")} ({variants.length})
        </span>
      </div>

      <div className="space-y-3">
        {variants.map((v) => {
          const isSelected = Boolean(rowSelection[v.id]);
          const displayTitle =
            v.name && v.name !== v.productName
              ? `${v.productName} · ${v.name}`
              : v.productName;
          const detailHref = `/products/${encodeURIComponent(v.productId)}?variantId=${encodeURIComponent(v.id)}`;

          return (
            <article
              key={v.id}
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
                    handleToggleOne(v.id, checked === true)
                  }
                  aria-label={tTable("selectRow", { label: displayTitle })}
                  className="mt-1 shrink-0"
                />
                <EntityThumbnail
                  src={v.imageUrl ?? v.productImageUrl}
                  alt={displayTitle}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <Link
                    href={detailHref}
                    onFocus={() =>
                      prefetchProductDetail(queryClient, v.productId)
                    }
                    className="line-clamp-2 text-sm leading-snug font-semibold text-foreground hover:underline"
                  >
                    {displayTitle}
                  </Link>
                  <div
                    translate="no"
                    className="break-all font-mono text-[11px] text-muted-foreground"
                  >
                    SKU: {v.sku}
                    {v.ean ? ` · EAN: ${v.ean}` : ""}
                  </div>
                  {v.usedInBundlesCount > 0 ? (
                    <div className="pt-0.5">
                      <Badge
                        variant="secondary"
                        className="gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] font-medium text-violet-800 dark:text-violet-200"
                      >
                        <Layers aria-hidden="true" className="size-2.5" />
                        <span>
                          {tBundles("usedInSetsLink", {
                            count: v.usedInBundlesCount,
                          })}
                        </span>
                      </Badge>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="space-y-2.5 px-3.5 py-3 text-xs tabular-nums">
                <div className="grid grid-cols-3 gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.sellable")}
                    </div>
                    <div
                      className={cn(
                        "text-sm font-semibold",
                        v.totalSellable <= 0
                          ? "text-destructive"
                          : v.isBelowMinStock
                            ? "text-amber-700 dark:text-amber-300"
                            : "text-foreground",
                      )}
                    >
                      {t("variantsTable.sellableCount", {
                        count: v.totalSellable,
                      })}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("variantsTable.stockBreakdown", {
                        onHand: v.totalOnHand,
                        reserved: v.totalReserved,
                      })}
                    </div>
                    {v.totalSellable <= 0 ? (
                      <div className="text-[11px] font-medium text-destructive">
                        {t("variantsTable.outOfStockLabel")}
                      </div>
                    ) : null}
                  </div>

                  <div className="min-w-0 space-y-0.5 border-l border-border/70 pl-2">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("variantsTable.columns.sales30d")}
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {t("variantsTable.soldCount", { count: v.sold30d })}
                    </div>
                  </div>

                  <div className="min-w-0 space-y-0.5 border-l border-border/70 pl-2">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("variantsTable.columns.offersAndCost")}
                    </div>
                    <div className="flex items-center gap-1 text-foreground">
                      <Link2
                        aria-hidden="true"
                        className="size-3 shrink-0 text-muted-foreground"
                      />
                      <span>
                        {t("variantsTable.offersCount", {
                          count: v.listingsCount,
                        })}
                      </span>
                    </div>
                    {v.linkedIntegrations.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {v.linkedIntegrations.map((ch) => (
                          <Badge
                            key={ch.integrationId}
                            variant="secondary"
                            className="px-1.5 py-0 text-[10px]"
                          >
                            {ch.name}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>

                {v.isBelowMinStock ||
                v.plannedIncomingQuantity > 0 ||
                v.nearestExpiresAt ? (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {v.nearestExpiresAt ? (
                      <ExpiryBadge
                        expiresAt={v.nearestExpiresAt}
                        quantity={
                          v.nearExpiryQuantity > 0
                            ? v.nearExpiryQuantity
                            : undefined
                        }
                      />
                    ) : null}
                    {v.isBelowMinStock ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        <AlertTriangle
                          aria-hidden="true"
                          className="size-3 shrink-0"
                        />
                        <span>
                          {t("variantsTable.belowMinBadge", {
                            min: v.minStockAlert ?? 0,
                          })}
                        </span>
                      </span>
                    ) : null}
                    {v.plannedIncomingQuantity > 0 ? (
                      <Badge
                        variant="outline"
                        className="border-blue-500/35 bg-blue-500/10 px-1.5 py-0 text-[10px] font-medium text-blue-700 tabular-nums dark:text-blue-300"
                      >
                        {t("variantsTable.plannedIncoming", {
                          count: v.plannedIncomingQuantity,
                        })}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="flex items-center gap-2 border-t border-border/70 px-3.5 py-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 flex-1 gap-1.5"
                  onClick={() => onAdjustStock(v)}
                >
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                  <span>{t("detail.adjustStock")}</span>
                </Button>
                <Link
                  href={detailHref}
                  onFocus={() =>
                    prefetchProductDetail(queryClient, v.productId)
                  }
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-9 shrink-0 gap-1 px-3",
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
                        aria-label={tTable("rowActionsLabel", { label: v.sku })}
                      />
                    }
                  >
                    <MoreHorizontal aria-hidden="true" className="size-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    {canWriteInventory && onDuplicateVariant ? (
                      <DropdownMenuItem onClick={() => onDuplicateVariant(v)}>
                        <Copy aria-hidden="true" className="size-4" />
                        <span>{t("expandedRow.duplicateVariant")}</span>
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onClick={() => onConnectOffer(v)}>
                      <Link2 aria-hidden="true" className="size-4" />
                      <span>{t("expandedRow.connectOffer")}</span>
                    </DropdownMenuItem>
                    {onDeleteVariant
                      ? (() => {
                          const deleteDisabledReason =
                            getDeleteVariantDisabledReason(
                              v,
                              tExpanded,
                              tBundles,
                            );
                          return (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                disabled={Boolean(deleteDisabledReason)}
                                onClick={() => onDeleteVariant(v)}
                              >
                                <Trash2 aria-hidden="true" className="size-4" />
                                <span>{t("expandedRow.deleteVariant")}</span>
                              </DropdownMenuItem>
                            </>
                          );
                        })()
                      : null}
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
