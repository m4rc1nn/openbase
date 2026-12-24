"use client";

import { useMemo, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { StorageVariantRow } from "@openbase/contracts";
import {
  AlertTriangle,
  Layers,
  Link2,
  PackagePlus,
  Pencil,
  SlidersHorizontal,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createExpandColumn,
  createSelectionColumn,
} from "@/components/data-table";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/formatters";
import { prefetchProductDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { ExpiryBadge } from "./expiry-badge";

const columnHelper = createColumnHelper<StorageVariantRow>();

export interface StorageVariantsTableProps {
  readonly variants: readonly StorageVariantRow[];
  readonly totalCount?: number;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly expandedVariantId: string | null;
  readonly onToggleExpand: (variantId: string) => void;
  readonly onAdjustStock: (row: StorageVariantRow) => void;
  readonly onConnectOffer: (row: StorageVariantRow) => void;
  readonly renderExpandedRow?: (row: StorageVariantRow) => ReactNode;
}

export function StorageVariantsTable({
  variants,
  totalCount,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  expandedVariantId,
  onToggleExpand,
  onAdjustStock,
  onConnectOffer,
  renderExpandedRow,
}: StorageVariantsTableProps) {
  const t = useTranslations("products");
  const tBundles = useTranslations("bundles");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { user, features } = useAuth();
  const canViewCost =
    features.purchaseCost && (!user || user.scopes.includes("analytics:read"));
  const canWriteInventory = Boolean(
    !user || user.scopes.includes("inventory:write"),
  );
  const data = useMemo(() => [...variants], [variants]);

  const columns = useMemo(
    () => [
      createSelectionColumn<StorageVariantRow>({
        selectAllAriaLabel: tTable("selectAllVisible"),
        getRowAriaLabel: (row) =>
          tTable("selectRow", {
            label: `${row.productName} ${row.name}`,
          }),
      }),
      createExpandColumn<StorageVariantRow>({
        headerLabel: t("table.expandColumn"),
        isRowExpanded: (row) => expandedVariantId === row.id,
        onToggleExpand: (row) => onToggleExpand(row.id),
        getControlsId: (row) => `storage-variant-details-${row.id}`,
        getAriaLabel: (row, expanded) =>
          expanded
            ? t("expandedRow.collapseVariantAria", { sku: row.sku })
            : t("expandedRow.expandVariantAria", { sku: row.sku }),
      }),
      columnHelper.accessor("sku", {
        header: t("variantsTable.columns.variant"),
        cell: ({ row }) => {
          const v = row.original;
          const displayTitle =
            v.name && v.name !== v.productName
              ? `${v.productName} · ${v.name}`
              : v.productName;
          const setsCount = v.usedInBundlesCount ?? 0;

          return (
            <div className="flex min-w-0 max-w-md items-center gap-3">
              <EntityThumbnail
                src={v.imageUrl ?? v.productImageUrl}
                alt={displayTitle}
                size="sm"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="truncate text-sm font-medium text-foreground">
                  {displayTitle}
                </div>
                <div
                  translate="no"
                  className="truncate font-mono text-[11px] text-muted-foreground"
                >
                  SKU: {v.sku}
                  {v.ean ? ` · EAN: ${v.ean}` : ""}
                </div>
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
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
                  {v.isBelowMinStock ? (
                    <Badge
                      variant="outline"
                      className="gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 py-0 text-[10px] font-medium text-amber-800 tabular-nums dark:text-amber-200"
                    >
                      <AlertTriangle aria-hidden="true" className="size-2.5" />
                      <span>
                        {t("variantsTable.belowMinBadge", {
                          min: v.minStockAlert ?? 0,
                        })}
                      </span>
                    </Badge>
                  ) : null}
                </div>
              </div>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "stock",
        header: t("variantsTable.columns.stock"),
        cell: ({ row }) => {
          const v = row.original;
          const planned = v.plannedIncomingQuantity ?? 0;
          return (
            <div className="space-y-0.5 text-xs tabular-nums">
              <div className="font-semibold text-foreground">
                {v.totalSellable <= 0 ? (
                  <Badge variant="destructive" className="px-1.5 py-0 text-xs">
                    {t("variantsTable.sellableCount", {
                      count: v.totalSellable,
                    })}
                  </Badge>
                ) : (
                  <span
                    className={cn(
                      v.isBelowMinStock && "text-amber-700 dark:text-amber-300",
                    )}
                  >
                    {t("variantsTable.sellableCount", {
                      count: v.totalSellable,
                    })}
                  </span>
                )}
              </div>
              <div className="whitespace-nowrap text-muted-foreground">
                {t("variantsTable.stockBreakdown", {
                  onHand: v.totalOnHand,
                  reserved: v.totalReserved,
                })}
              </div>
              {planned > 0 ? (
                <Badge
                  variant="outline"
                  className="border-blue-500/35 bg-blue-500/10 px-1.5 py-0 text-[10px] font-medium text-blue-700 tabular-nums dark:text-blue-300"
                >
                  {t("variantsTable.plannedIncoming", { count: planned })}
                </Badge>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "sales30d",
        header: t("variantsTable.columns.sales30d"),
        cell: ({ row }) => {
          const v = row.original;
          const sold30d = v.sold30d ?? 0;
          const daysLeft = v.daysOfStockLeft ?? null;

          return (
            <div className="space-y-0.5 text-xs tabular-nums">
              <div className="font-semibold text-foreground">
                {t("variantsTable.soldCount", { count: sold30d })}
              </div>
              {v.totalSellable <= 0 ? (
                <div className="font-medium text-destructive">
                  {t("variantsTable.outOfStockLabel")}
                </div>
              ) : daysLeft !== null ? (
                <div
                  className={cn(
                    daysLeft <= 7
                      ? "font-medium text-destructive"
                      : daysLeft <= 14
                        ? "font-medium text-amber-700 dark:text-amber-300"
                        : "text-muted-foreground",
                  )}
                >
                  {t("variantsTable.daysLeft", { days: daysLeft })}
                </div>
              ) : (
                <div className="text-muted-foreground">—</div>
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "expiry",
        header: t("variantsTable.columns.expiry"),
        cell: ({ row }) => {
          const v = row.original;
          if (!v.nearestExpiresAt) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <ExpiryBadge
              expiresAt={v.nearestExpiresAt}
              quantity={
                v.nearExpiryQuantity && v.nearExpiryQuantity > 0
                  ? v.nearExpiryQuantity
                  : undefined
              }
            />
          );
        },
      }),
      columnHelper.display({
        id: "offersAndCost",
        header: t("variantsTable.columns.offersAndCost"),
        cell: ({ row }) => {
          const v = row.original;
          return (
            <div className="space-y-0.5 text-xs tabular-nums">
              <div className="flex items-center gap-1 text-foreground">
                <Link2
                  aria-hidden="true"
                  className="size-3 text-muted-foreground"
                />
                <span>
                  {t("variantsTable.offersCount", { count: v.listingsCount })}
                </span>
              </div>
              {canViewCost && v.purchasePriceGross !== null ? (
                <div className="text-muted-foreground">
                  {formatMoney(v.purchasePriceGross, v.currency, locale)}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{t("table.detailsColumn")}</span>
        ),
        cell: ({ row }) => {
          const v = row.original;
          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", { label: v.sku })}
              primaryAction={{
                id: "adjust-stock",
                label: t("detail.adjustStock"),
                ariaLabel: `${t("detail.adjustStock")} ${v.sku}`,
                icon: (
                  <SlidersHorizontal aria-hidden="true" className="size-4" />
                ),
                onSelect: () => onAdjustStock(v),
              }}
              secondaryAction={{
                id: "edit",
                label: t("table.detailsTooltip"),
                ariaLabel: t("table.openDetails", { name: v.productName }),
                icon: <Pencil aria-hidden="true" className="size-4" />,
                href: `/products/${encodeURIComponent(v.productId)}?variantId=${encodeURIComponent(v.id)}`,
                onPrefetch: () =>
                  prefetchProductDetail(queryClient, v.productId),
              }}
              groups={[
                {
                  id: "actions",
                  items: [
                    {
                      id: "connect-offer",
                      label: t("expandedRow.connectOffer"),
                      icon: <Link2 aria-hidden="true" className="size-4" />,
                      onSelect: () => onConnectOffer(v),
                    },
                    ...(canWriteInventory
                      ? [
                          {
                            id: "plan-delivery",
                            label: t("variantsTable.planDeliveryAction"),
                            icon: (
                              <PackagePlus
                                aria-hidden="true"
                                className="size-4"
                              />
                            ),
                            href: `/deliveries/new?variantIds=${encodeURIComponent(v.id)}`,
                          },
                        ]
                      : []),
                  ],
                },
              ]}
            />
          );
        },
      }),
    ],
    [
      canViewCost,
      canWriteInventory,
      expandedVariantId,
      locale,
      onAdjustStock,
      onConnectOffer,
      onToggleExpand,
      queryClient,
      t,
      tBundles,
      tTable,
    ],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    state: { rowSelection },
    getRowId: (row) => row.id,
    enableRowSelection: true,
    onRowSelectionChange,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-3">
      <DataTable
        table={table}
        caption={t("variantsTable.caption")}
        captionId="storage-variants-table-caption"
        expandedRowId={expandedVariantId}
        getRowId={(row) => row.id}
        getExpandedPanelId={(rowId) => `storage-variant-details-${rowId}`}
        onRowClick={(row) => onToggleExpand(row.id)}
        renderExpandedRow={renderExpandedRow}
      />

      <DataTablePagination
        loadedCount={variants.length}
        totalCount={totalCount}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}
