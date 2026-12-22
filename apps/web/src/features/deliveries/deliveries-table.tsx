"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { DeliverySummary } from "@openbase/contracts";
import { Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
} from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { prefetchDeliveryDetail } from "@/lib/prefetch";

const columnHelper = createColumnHelper<DeliverySummary>();

export interface DeliveriesTableProps {
  readonly deliveries: readonly DeliverySummary[];
  readonly totalCount?: number;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onDelete: (delivery: DeliverySummary) => void;
}

export function DeliveriesTable({
  deliveries,
  totalCount,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onDelete,
}: DeliveriesTableProps) {
  const t = useTranslations("deliveries");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();

  const data = useMemo(() => [...deliveries], [deliveries]);

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "delivery",
        header: t("columns.delivery"),
        cell: ({ row }) => {
          const delivery = row.original;
          return (
            <div className="min-w-0 space-y-0.5">
              <div
                translate="no"
                className="font-mono text-sm font-semibold text-foreground"
              >
                {delivery.number}
              </div>
              {delivery.externalDocumentNumber ? (
                <div
                  translate="no"
                  className="truncate text-xs text-muted-foreground"
                >
                  {delivery.externalDocumentNumber}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "supplier",
        header: t("columns.supplier"),
        cell: ({ row }) => {
          const supplier = row.original.supplierName;
          return supplier ? (
            <span className="truncate text-sm text-foreground">{supplier}</span>
          ) : (
            <span className="text-xs text-muted-foreground">
              {t("table.noSupplier")}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: "receivedAt",
        header: t("columns.receivedAt"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">
            {formatTimestamp(row.original.receivedAt, locale)}
          </span>
        ),
      }),
      columnHelper.display({
        id: "items",
        header: t("columns.items"),
        cell: ({ row }) => {
          const delivery = row.original;
          const previewTitle = delivery.previewItems
            .map(
              (item) => `${item.quantity}x ${item.productName} (${item.sku})`,
            )
            .join("\n");

          return (
            <div
              className="flex flex-wrap items-center gap-2 text-sm tabular-nums"
              title={previewTitle || undefined}
            >
              <span className="whitespace-nowrap text-foreground">
                {t("table.itemsSummary", {
                  items: delivery.itemsCount,
                  qty: delivery.totalQuantity,
                })}
              </span>
              {delivery.consumedQuantity > 0 ? (
                <Badge
                  variant="secondary"
                  className="px-1.5 py-0 text-[11px] font-normal tabular-nums"
                >
                  {t("table.consumedBadge", {
                    count: delivery.consumedQuantity,
                  })}
                </Badge>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "totalValue",
        header: () => (
          <span className="block text-right">{t("columns.totalValue")}</span>
        ),
        cell: ({ row }) => {
          const { totalPurchaseGross, currency } = row.original;
          return (
            <div className="whitespace-nowrap text-right text-sm font-medium tabular-nums">
              {totalPurchaseGross !== null && currency ? (
                formatMoney(totalPurchaseGross, currency, locale)
              ) : (
                <span className="text-xs font-normal text-muted-foreground">
                  {t("table.noValue")}
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        cell: ({ row }) => {
          const delivery = row.original;
          const editHref = `/deliveries/${encodeURIComponent(delivery.id)}`;
          const isDeleteBlocked = delivery.consumedQuantity > 0;

          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", { label: delivery.number })}
              primaryAction={{
                id: "edit",
                label: t("editDelivery"),
                ariaLabel: t("editDeliveryAria", { number: delivery.number }),
                icon: <Pencil aria-hidden="true" className="size-4" />,
                href: editHref,
                onPrefetch: () =>
                  prefetchDeliveryDetail(queryClient, delivery.id),
              }}
              groups={[
                {
                  id: "destructive",
                  items: [
                    {
                      id: "delete",
                      label: t("deleteDelivery"),
                      icon: <Trash2 aria-hidden="true" className="size-4" />,
                      variant: "destructive",
                      disabled: isDeleteBlocked,
                      disabledReason: isDeleteBlocked
                        ? t("deleteDisabledConsumed")
                        : undefined,
                      onSelect: () => onDelete(delivery),
                    },
                  ],
                },
              ]}
            />
          );
        },
      }),
    ],
    [locale, onDelete, queryClient, t, tTable],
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
        caption={t("table.caption")}
        captionId="deliveries-table-caption"
        onRowClick={(delivery) =>
          router.push(`/deliveries/${encodeURIComponent(delivery.id)}`)
        }
      />

      <DataTablePagination
        loadedCount={deliveries.length}
        totalCount={totalCount}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}
