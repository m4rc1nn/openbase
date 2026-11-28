"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  InventoryReferenceType,
  type InventoryMovement,
} from "@openbase/contracts";
import { useLocale, useTranslations } from "next-intl";
import { DataTable, DataTablePagination } from "@/components/data-table";
import {
  StatusBadge,
  mapInventoryMovementTone,
} from "@/components/openbase/status-badge";
import { formatTimestamp } from "@/lib/formatters";

const columnHelper = createColumnHelper<InventoryMovement>();

export interface InventoryMovementsTableProps {
  readonly movements: readonly InventoryMovement[];
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
}

export function InventoryMovementsTable({
  movements,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: InventoryMovementsTableProps) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const data = useMemo(() => [...movements], [movements]);

  const columns = useMemo(
    () => [
      columnHelper.accessor("type", {
        header: t("movements.type"),
        cell: ({ getValue }) => {
          const type = getValue();
          return (
            <StatusBadge
              label={t(`movementType.${type}`)}
              tone={mapInventoryMovementTone(type)}
            />
          );
        },
      }),
      columnHelper.accessor("warehouseCode", {
        header: t("movements.warehouse"),
        cell: ({ row }) => (
          <span translate="no" className="font-mono text-xs">
            {row.original.warehouseCode ?? row.original.warehouseId}
          </span>
        ),
      }),
      columnHelper.accessor("sku", {
        header: t("movements.sku"),
        cell: ({ row }) => {
          const mov = row.original;
          return (
            <div className="min-w-0 max-w-xs space-y-0.5">
              {mov.productId ? (
                <Link
                  href={`/products?productId=${encodeURIComponent(mov.productId)}`}
                  className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {mov.productName ?? mov.sku ?? mov.variantId}
                </Link>
              ) : null}
              <div
                translate="no"
                className="font-mono text-xs text-muted-foreground"
              >
                {mov.sku ?? mov.variantId}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("deltaOnHand", {
        header: () => (
          <span className="block text-right">{t("movements.deltaOnHand")}</span>
        ),
        cell: ({ getValue }) => {
          const val = getValue();
          return (
            <div className="text-right font-medium tabular-nums">
              {val > 0 ? `+${val}` : val}
            </div>
          );
        },
      }),
      columnHelper.accessor("deltaReserved", {
        header: () => (
          <span className="block text-right">
            {t("movements.deltaReserved")}
          </span>
        ),
        cell: ({ getValue }) => {
          const val = getValue();
          return (
            <div className="text-right text-muted-foreground tabular-nums">
              {val > 0 ? `+${val}` : val}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "resulting",
        header: () => (
          <span className="block text-right">{t("movements.resulting")}</span>
        ),
        cell: ({ row }) => (
          <div className="text-right tabular-nums">
            {row.original.resultingOnHand} / {row.original.resultingReserved}
          </div>
        ),
      }),
      columnHelper.display({
        id: "reference",
        header: t("movements.reference"),
        cell: ({ row }) => {
          const mov = row.original;
          if (
            mov.referenceType === InventoryReferenceType.ORDER &&
            mov.referenceId
          ) {
            return (
              <Link
                href={`/orders?orderId=${encodeURIComponent(mov.referenceId)}`}
                className="font-mono text-xs text-foreground underline-offset-4 hover:underline"
              >
                Order #{mov.referenceId.slice(0, 8)}
              </Link>
            );
          }
          return (
            <span className="text-xs text-muted-foreground">
              {mov.referenceType}
            </span>
          );
        },
      }),
      columnHelper.accessor("reason", {
        header: t("movements.reason"),
        cell: ({ getValue }) => (
          <span className="block max-w-xs truncate text-xs text-muted-foreground">
            {getValue() ?? "—"}
          </span>
        ),
      }),
      columnHelper.accessor("createdAt", {
        header: t("movements.createdAt"),
        cell: ({ getValue }) => (
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatTimestamp(getValue(), locale)}
          </span>
        ),
      }),
    ],
    [locale, t],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-3">
      <DataTable
        table={table}
        caption={t("movementsTab")}
        captionId="inventory-movements-table-caption"
      />

      <DataTablePagination
        loadedCount={movements.length}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}

