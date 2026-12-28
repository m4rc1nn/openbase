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
  Copy,
  Layers,
  Link2,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createExpandColumn,
  createSelectionColumn,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Badge } from "@/components/ui/badge";
import { prefetchProductDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { ExpiryBadge } from "./expiry-badge";
import { getDeleteVariantDisabledReason } from "./product-delete-dialogs";
import { StorageVariantMobileCards } from "./storage-variant-mobile-cards";

const columnHelper = createColumnHelper<StorageVariantRow>();

export interface StorageVariantsTableProps {
  readonly variants: readonly StorageVariantRow[];
  readonly totalCount?: number;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly expandedVariantId: string | null;
  readonly onToggleExpand: (variantId: string) => void;
  readonly onAdjustStock: (row: StorageVariantRow) => void;
  readonly onConnectOffer: (row: StorageVariantRow) => void;
  readonly onDuplicateVariant?: (row: StorageVariantRow) => void;
  readonly onDeleteVariant?: (row: StorageVariantRow) => void;
  readonly renderExpandedRow?: (row: StorageVariantRow) => ReactNode;
}

export function StorageVariantsTable({
  variants,
  totalCount,
  pageSize,
  onPageSizeChange,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  expandedVariantId,
  onToggleExpand,
  onAdjustStock,
  onConnectOffer,
  onDuplicateVariant,
  onDeleteVariant,
  renderExpandedRow,
}: StorageVariantsTableProps) {
  const t = useTranslations("products");
  const tExpanded = useTranslations("products.expandedRow");
  const tBundles = useTranslations("bundles");
  const tTable = useTranslations("dataTable");
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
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
          const setsCount = v.usedInBundlesCount;

          return (
            <div className="flex min-w-0 max-w-[205px] items-center gap-2.5 xl:max-w-[225px] 2xl:max-w-sm">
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
                {setsCount > 0 ? (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <Badge
                      variant="secondary"
                      className="gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] font-medium text-violet-800 dark:text-violet-200"
                    >
                      <Layers aria-hidden="true" className="size-2.5" />
                      <span>
                        {tBundles("usedInSetsLink", { count: setsCount })}
                      </span>
                    </Badge>
                  </div>
                ) : null}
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
          const planned = v.plannedIncomingQuantity;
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
              {v.totalSellable <= 0 ? (
                <div className="text-[11px] font-medium whitespace-nowrap text-destructive">
                  {t("variantsTable.outOfStockLabel")}
                </div>
              ) : null}
              {v.isBelowMinStock ? (
                <div className="inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap text-amber-700 dark:text-amber-300">
                  <AlertTriangle
                    aria-hidden="true"
                    className="size-3 shrink-0"
                  />
                  <span>
                    {t("variantsTable.belowMinBadge", {
                      min: v.minStockAlert ?? 0,
                    })}
                  </span>
                </div>
              ) : null}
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
          const sold30d = v.sold30d;

          return (
            <div className="text-xs font-semibold whitespace-nowrap text-foreground tabular-nums">
              {t("variantsTable.soldCount", { count: sold30d })}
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
                v.nearExpiryQuantity > 0 ? v.nearExpiryQuantity : undefined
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
            <div className="space-y-1 text-xs tabular-nums">
              <div className="flex items-center gap-1 text-foreground">
                <Link2
                  aria-hidden="true"
                  className="size-3 text-muted-foreground"
                />
                <span>
                  {t("variantsTable.offersCount", { count: v.listingsCount })}
                </span>
              </div>
              {v.linkedIntegrations.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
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
          const deleteDisabledReason = getDeleteVariantDisabledReason(
            v,
            tExpanded,
            tBundles,
          );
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
                    ...(canWriteInventory && onDuplicateVariant
                      ? [
                          {
                            id: "duplicate-variant",
                            label: t("expandedRow.duplicateVariant"),
                            icon: (
                              <Copy aria-hidden="true" className="size-4" />
                            ),
                            onSelect: () => onDuplicateVariant(v),
                          },
                        ]
                      : []),
                    {
                      id: "connect-offer",
                      label: t("expandedRow.connectOffer"),
                      icon: <Link2 aria-hidden="true" className="size-4" />,
                      onSelect: () => onConnectOffer(v),
                    },
                  ],
                },
                ...(onDeleteVariant
                  ? [
                      {
                        id: "destructive",
                        items: [
                          {
                            id: "delete-variant",
                            label: t("expandedRow.deleteVariant"),
                            ariaLabel: t("expandedRow.deleteVariantAria", {
                              sku: v.sku,
                            }),
                            icon: (
                              <Trash2 aria-hidden="true" className="size-4" />
                            ),
                            variant: "destructive" as const,
                            disabled: Boolean(deleteDisabledReason),
                            disabledReason: deleteDisabledReason,
                            onSelect: () => onDeleteVariant(v),
                          },
                        ],
                      },
                    ]
                  : []),
              ]}
            />
          );
        },
      }),
    ],
    [
      canWriteInventory,
      expandedVariantId,
      onAdjustStock,
      onConnectOffer,
      onDeleteVariant,
      onDuplicateVariant,
      onToggleExpand,
      queryClient,
      t,
      tBundles,
      tExpanded,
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
      <div className="md:hidden">
        <StorageVariantMobileCards
          variants={variants}
          rowSelection={rowSelection}
          onRowSelectionChange={onRowSelectionChange}
          onAdjustStock={onAdjustStock}
          onConnectOffer={onConnectOffer}
          onDuplicateVariant={onDuplicateVariant}
          onDeleteVariant={onDeleteVariant}
        />
      </div>

      <div className="hidden md:block">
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
      </div>

      <DataTablePagination
        loadedCount={variants.length}
        totalCount={totalCount}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
        pageSize={pageSize}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
