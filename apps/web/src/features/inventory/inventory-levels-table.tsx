"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { InventoryLevel } from "@openbase/contracts";
import { Building2, History, Package, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createSelectionColumn,
} from "@/components/data-table";
import { Badge } from "@/components/ui/badge";

const columnHelper = createColumnHelper<InventoryLevel>();

export interface InventoryLevelsTableProps {
  readonly levels: readonly InventoryLevel[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onAdjustStock: (level: InventoryLevel) => void;
  readonly onViewMovementHistory: (level: InventoryLevel) => void;
  readonly onViewWarehouse: (warehouseId: string) => void;
}

export function InventoryLevelsTable({
  levels,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onAdjustStock,
  onViewMovementHistory,
  onViewWarehouse,
}: InventoryLevelsTableProps) {
  const t = useTranslations("inventory");
  const tTable = useTranslations("dataTable");
  const data = useMemo(() => [...levels], [levels]);

  const columns = useMemo(
    () => [
      createSelectionColumn<InventoryLevel>({
        selectAllAriaLabel: tTable("selectAllVisible"),
        getRowAriaLabel: (lvl) =>
          tTable("selectRow", { label: `${lvl.sku} (${lvl.warehouseCode})` }),
      }),
      columnHelper.accessor("productName", {
        header: t("columns.product"),
        cell: ({ row }) => {
          const lvl = row.original;
          return (
            <div className="min-w-0 max-w-md space-y-0.5">
              <Link
                href={`/products?productId=${encodeURIComponent(lvl.productId)}`}
                className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {lvl.productName}
              </Link>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span>{lvl.variantName}</span>
                <span>·</span>
                <span translate="no" className="font-mono">
                  SKU: {lvl.sku}
                </span>
                {lvl.ean ? (
                  <span translate="no" className="font-mono">
                    EAN: {lvl.ean}
                  </span>
                ) : null}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("warehouseCode", {
        header: t("columns.warehouse"),
        cell: ({ row }) => {
          const lvl = row.original;
          return (
            <div className="flex items-center gap-1.5">
              <Badge variant="outline" translate="no">
                {lvl.warehouseCode}
              </Badge>
              <span className="hidden text-xs text-muted-foreground xl:inline">
                {lvl.warehouseName}
              </span>
            </div>
          );
        },
      }),
      columnHelper.accessor("onHand", {
        header: () => (
          <span className="block text-right">{t("columns.onHand")}</span>
        ),
        cell: ({ getValue }) => (
          <div className="text-right tabular-nums">{getValue()}</div>
        ),
      }),
      columnHelper.accessor("reserved", {
        header: () => (
          <span className="block text-right">{t("columns.reserved")}</span>
        ),
        cell: ({ getValue }) => (
          <div className="text-right text-muted-foreground tabular-nums">
            {getValue()}
          </div>
        ),
      }),
      columnHelper.accessor("unreserved", {
        header: () => (
          <span className="block text-right">{t("columns.unreserved")}</span>
        ),
        cell: ({ getValue }) => {
          const val = getValue();
          return (
            <div className="text-right tabular-nums">
              {val < 0 ? (
                <Badge variant="destructive" className="tabular-nums">
                  {val}
                </Badge>
              ) : (
                val
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor("safetyStock", {
        header: () => (
          <span className="block text-right">{t("columns.safetyStock")}</span>
        ),
        cell: ({ getValue }) => (
          <div className="text-right text-muted-foreground tabular-nums">
            {getValue()}
          </div>
        ),
      }),
      columnHelper.accessor("sellable", {
        header: () => (
          <span className="block text-right">{t("columns.sellable")}</span>
        ),
        cell: ({ getValue }) => (
          <div className="text-right font-semibold tabular-nums">
            {getValue()}
          </div>
        ),
      }),
      columnHelper.display({
        id: "version",
        header: () => (
          <span className="block text-right">{t("columns.version")}</span>
        ),
        cell: ({ row }) => (
          <div
            translate="no"
            className="text-right font-mono text-xs text-muted-foreground tabular-nums"
          >
            v{row.original.stockVersion} / r{row.original.aggregateRevision}
          </div>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{tTable("operations")}</span>,
        cell: ({ row }) => {
          const lvl = row.original;
          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", {
                label: `${lvl.sku} (${lvl.warehouseCode})`,
              })}
              groups={[
                {
                  id: "stock",
                  items: [
                    {
                      id: "adjust",
                      label: t("adjustButton"),
                      icon: (
                        <SlidersHorizontal
                          aria-hidden="true"
                          className="size-4"
                        />
                      ),
                      onSelect: () => onAdjustStock(lvl),
                    },
                    {
                      id: "history",
                      label: t("actions.viewMovements"),
                      icon: <History aria-hidden="true" className="size-4" />,
                      onSelect: () => onViewMovementHistory(lvl),
                    },
                  ],
                },
                {
                  id: "related",
                  items: [
                    {
                      id: "product",
                      label: t("actions.viewProduct"),
                      icon: <Package aria-hidden="true" className="size-4" />,
                      href: `/products?productId=${encodeURIComponent(lvl.productId)}`,
                    },
                    {
                      id: "warehouse",
                      label: t("actions.viewWarehouse"),
                      icon: <Building2 aria-hidden="true" className="size-4" />,
                      onSelect: () => onViewWarehouse(lvl.warehouseId),
                    },
                  ],
                },
              ]}
            />
          );
        },
      }),
    ],
    [onAdjustStock, onViewMovementHistory, onViewWarehouse, t, tTable],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    state: {
      rowSelection,
    },
    getRowId: (row) => row.id,
    enableRowSelection: true,
    onRowSelectionChange,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-3">
      <DataTable
        table={table}
        caption={t("levelsTab")}
        captionId="inventory-levels-table-caption"
      />

      <DataTablePagination
        loadedCount={levels.length}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}
