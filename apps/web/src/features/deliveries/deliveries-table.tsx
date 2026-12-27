"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { DeliveryStatus, type DeliverySummary } from "@openbase/contracts";
import { Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapDeliveryStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  formatLocalDate,
  formatMoney,
  formatTimestamp,
} from "@/lib/formatters";
import { prefetchDeliveryDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { DeliveryMobileCards } from "./delivery-mobile-cards";

const columnHelper = createColumnHelper<DeliverySummary>();

export interface DeliveriesTableProps {
  readonly deliveries: readonly DeliverySummary[];
  readonly totalCount?: number;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly canWriteInventory?: boolean;
  readonly canReceiveDeliveries?: boolean;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onDelete: (delivery: DeliverySummary) => void;
}

export function DeliveriesTable({
  deliveries,
  totalCount,
  pageSize,
  onPageSizeChange,
  canWriteInventory = true,
  canReceiveDeliveries = true,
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
          const isDraft = delivery.status === DeliveryStatus.DRAFT;
          return (
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  translate="no"
                  className="font-mono text-sm font-semibold text-foreground"
                >
                  {delivery.number}
                </span>
                <StatusBadge
                  label={isDraft ? t("status.DRAFT") : t("status.RECEIVED")}
                  tone={mapDeliveryStatusTone(
                    isDraft ? DeliveryStatus.DRAFT : DeliveryStatus.RECEIVED,
                  )}
                />
              </div>
              {delivery.externalDocumentNumber ? (
                <div
                  translate="no"
                  className="truncate text-xs text-muted-foreground"
                >
                  {delivery.externalDocumentNumber}
                </div>
              ) : delivery.plannedNumber ? (
                <div
                  translate="no"
                  className="truncate font-mono text-[11px] text-muted-foreground"
                >
                  {t("table.fromPlanned", { number: delivery.plannedNumber })}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "contents",
        header: t("columns.contents"),
        cell: ({ row }) => {
          const delivery = row.original;
          const visibleItems = delivery.previewItems.slice(0, 2);
          const remaining = delivery.itemsCount - visibleItems.length;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {visibleItems.map((item, idx) => (
                <span
                  key={`${delivery.id}-${item.sku}-${idx}`}
                  className="inline-flex max-w-[200px] items-center gap-1.5 rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs text-foreground"
                >
                  <EntityThumbnail
                    src={item.imageUrl}
                    alt={item.productName}
                    size="sm"
                    className="size-4 shrink-0 rounded"
                  />
                  <span className="truncate tabular-nums">
                    {item.quantity}x {item.productName}
                  </span>
                </span>
              ))}
              {remaining > 0 ? (
                <Badge
                  variant="outline"
                  className="px-1.5 py-0 text-[11px] text-muted-foreground tabular-nums"
                >
                  {t("table.moreItems", { count: remaining })}
                </Badge>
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
        id: "totalValue",
        header: () => (
          <span className="block text-right">{t("columns.totalValue")}</span>
        ),
        cell: ({ row }) => {
          const delivery = row.original;
          const { totalPurchaseGross, currency } = delivery;
          return (
            <div className="space-y-0.5 text-right tabular-nums">
              <div className="whitespace-nowrap text-xs text-muted-foreground">
                {t("table.itemsSummary", {
                  items: delivery.itemsCount,
                  qty: delivery.totalQuantity,
                })}
              </div>
              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap text-sm font-medium">
                <span>
                  {totalPurchaseGross !== null && currency
                    ? formatMoney(totalPurchaseGross, currency, locale)
                    : t("table.noValue")}
                </span>
                {delivery.consumedQuantity > 0 ? (
                  <Badge
                    variant="secondary"
                    className="px-1.5 py-0 text-[10px] font-normal tabular-nums"
                  >
                    {t("table.consumedBadge", {
                      count: delivery.consumedQuantity,
                    })}
                  </Badge>
                ) : null}
              </div>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "date",
        header: t("columns.date"),
        cell: ({ row }) => {
          const delivery = row.original;
          const isDraft = delivery.status === DeliveryStatus.DRAFT;
          if (isDraft) {
            return delivery.plannedAt ? (
              <Badge
                variant="outline"
                className="border-blue-500/30 bg-blue-500/5 px-2 py-0.5 text-xs font-normal text-blue-700 tabular-nums dark:text-blue-300"
              >
                {t("table.etaDate", {
                  date: formatLocalDate(delivery.plannedAt, locale),
                })}
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground">
                {t("table.noEta")}
              </span>
            );
          }
          return (
            <span className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">
              {delivery.receivedAt
                ? formatTimestamp(delivery.receivedAt, locale)
                : "-"}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        cell: ({ row }) => {
          const delivery = row.original;
          const isDraft = delivery.status === DeliveryStatus.DRAFT;
          const editHref = `/deliveries/${encodeURIComponent(delivery.id)}`;
          const receiveHref = `/deliveries/${encodeURIComponent(delivery.id)}?mode=receive`;
          const isDeleteBlocked = !isDraft && delivery.consumedQuantity > 0;

          return (
            <div className="flex items-center justify-end gap-1.5">
              {isDraft && canReceiveDeliveries ? (
                <Link
                  href={receiveHref}
                  onClick={(event) => event.stopPropagation()}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-8 px-2.5 text-xs",
                  )}
                >
                  {t("table.receiveAction")}
                </Link>
              ) : null}
              <DataTableRowActions
                ariaLabel={tTable("rowActionsLabel", {
                  label: delivery.number,
                })}
                primaryAction={{
                  id: "edit",
                  label: t("editDelivery"),
                  ariaLabel: t("editDeliveryAria", { number: delivery.number }),
                  icon: <Pencil aria-hidden="true" className="size-4" />,
                  href: editHref,
                  onPrefetch: () =>
                    prefetchDeliveryDetail(queryClient, delivery.id),
                }}
                groups={
                  canWriteInventory
                    ? [
                        {
                          id: "destructive",
                          items: [
                            {
                              id: "delete",
                              label: t("deleteDelivery"),
                              icon: (
                                <Trash2 aria-hidden="true" className="size-4" />
                              ),
                              variant: "destructive",
                              disabled: isDeleteBlocked,
                              disabledReason: isDeleteBlocked
                                ? t("deleteDisabledConsumed")
                                : undefined,
                              onSelect: () => onDelete(delivery),
                            },
                          ],
                        },
                      ]
                    : []
                }
              />
            </div>
          );
        },
      }),
    ],
    [
      canReceiveDeliveries,
      canWriteInventory,
      locale,
      onDelete,
      queryClient,
      t,
      tTable,
    ],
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
      <div className="md:hidden">
        <DeliveryMobileCards
          deliveries={deliveries}
          canWriteInventory={canWriteInventory}
          canReceiveDeliveries={canReceiveDeliveries}
          onDelete={onDelete}
        />
      </div>

      <div className="hidden md:block">
        <DataTable
          table={table}
          caption={t("table.caption")}
          captionId="deliveries-table-caption"
          onRowClick={(delivery) =>
            router.push(`/deliveries/${encodeURIComponent(delivery.id)}`)
          }
        />
      </div>

      <DataTablePagination
        loadedCount={deliveries.length}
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
