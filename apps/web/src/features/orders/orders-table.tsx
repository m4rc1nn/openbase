"use client";

import { useMemo } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { Download, ExternalLink, Eye, PackageCheck, Tag } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createSelectionColumn,
  type RowActionGroup,
} from "@/components/data-table";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapPaymentStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { formatMoney, formatTimestamp } from "@/lib/formatters";

const columnHelper = createColumnHelper<OrderSummary>();

export interface OrdersTableProps {
  readonly orders: readonly OrderSummary[];
  readonly integrationNames: ReadonlyMap<string, string>;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrdersTable({
  orders,
  integrationNames,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onOpenOrder,
  onRequestStatusTransition,
}: OrdersTableProps) {
  const t = useTranslations("orders");
  const locale = useLocale();
  const data = useMemo(() => [...orders], [orders]);

  const columns = useMemo(
    () => [
      createSelectionColumn<OrderSummary>({
        selectAllAriaLabel: t("table.selectAll"),
        getRowAriaLabel: (order) =>
          t("table.selectOrder", { externalOrderId: order.externalOrderId }),
      }),
      columnHelper.accessor("externalOrderId", {
        header: t("table.columns.order"),
        cell: ({ row }) => {
          const order = row.original;
          const integrationName = integrationNames.get(order.integrationId);
          return (
            <div className="min-w-0 max-w-52 space-y-0.5">
              <button
                type="button"
                translate="no"
                onClick={() => onOpenOrder(order.id)}
                className="block max-w-full truncate text-left font-mono text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {order.externalOrderId}
              </button>
              {integrationName ? (
                <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                  {integrationName}
                </Badge>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.accessor("customerName", {
        header: t("table.columns.customer"),
        cell: ({ row }) => {
          const order = row.original;
          return (
            <div className="min-w-0 max-w-56">
              <div className="truncate font-medium text-foreground">
                {order.customerName}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {order.customerEmail}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("status", {
        header: t("table.columns.status"),
        cell: ({ getValue }) => {
          const status = getValue();
          return (
            <StatusBadge
              label={t(`status.${status}`)}
              tone={mapOrderStatusTone(status)}
            />
          );
        },
      }),
      columnHelper.accessor("paymentStatus", {
        header: t("table.columns.payment"),
        cell: ({ getValue }) => {
          const paymentStatus = getValue();
          return (
            <StatusBadge
              label={t(`paymentStatus.${paymentStatus}`)}
              tone={mapPaymentStatusTone(paymentStatus)}
            />
          );
        },
      }),
      columnHelper.display({
        id: "shipment",
        header: t("table.columns.shipment"),
        cell: ({ row }) => {
          const shipment = row.original.shipment;
          if (!shipment) {
            return (
              <span className="text-xs text-muted-foreground">
                {t("table.noShipment")}
              </span>
            );
          }

          return (
            <div className="min-w-0 max-w-44 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium">{shipment.carrier}</span>
                <StatusBadge
                  label={
                    isKnownShipmentStatus(shipment.status)
                      ? t(`detail.shipmentStatus.${shipment.status}`)
                      : shipment.status
                  }
                  tone={mapShipmentStatusTone(shipment.status)}
                  showDot={false}
                  className="px-1.5 py-0 text-[10px]"
                />
              </div>
              <div
                translate="no"
                className="truncate font-mono text-xs text-muted-foreground"
              >
                {shipment.trackingNumber}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("totalGross", {
        header: () => (
          <span className="block text-right">{t("table.columns.total")}</span>
        ),
        cell: ({ row }) => (
          <div className="text-right font-medium tabular-nums">
            {formatMoney(
              row.original.totalGross,
              row.original.currency,
              locale,
            )}
          </div>
        ),
      }),
      columnHelper.accessor("createdAt", {
        header: t("table.columns.created"),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatTimestamp(
              row.original.externalCreatedAt ?? row.original.createdAt,
              locale,
            )}
          </span>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{t("table.columns.actions")}</span>
        ),
        cell: ({ row }) => {
          const order = row.original;
          const allowedNext = ORDER_STATUS_TRANSITIONS[order.status];
          const shipment = order.shipment;

          const groups: RowActionGroup[] = [
            {
              id: "primary",
              items: [
                {
                  id: "view-details",
                  label: t("table.viewDetails"),
                  icon: <Eye aria-hidden="true" className="size-4" />,
                  onSelect: () => onOpenOrder(order.id),
                },
                {
                  id: "go-packing",
                  label: t("table.goToPacking"),
                  icon: <PackageCheck aria-hidden="true" className="size-4" />,
                  href: `/packing?orderId=${encodeURIComponent(order.id)}`,
                },
              ],
            },
            {
              id: "shipment",
              items: [
                {
                  id: "download-label",
                  label: t("detail.downloadLabel"),
                  icon: <Download aria-hidden="true" className="size-4" />,
                  hidden: !shipment?.hasLabel,
                  href: shipment?.hasLabel
                    ? getShipmentLabelUrl(order.id)
                    : undefined,
                  download: true,
                },
                {
                  id: "track-shipment",
                  label: t("table.trackShipment"),
                  icon: <ExternalLink aria-hidden="true" className="size-4" />,
                  hidden: !shipment?.trackingUrl,
                  href: shipment?.trackingUrl ?? undefined,
                  external: true,
                },
              ],
            },
          ];

          if (allowedNext.length > 0) {
            groups.push({
              id: "status-transitions",
              label: t("table.changeStatus"),
              items: allowedNext.map((nextStatus) => {
                const isDestructive =
                  nextStatus === OrderStatus.CANCELLED ||
                  nextStatus === OrderStatus.RETURNED;
                return {
                  id: `status-${nextStatus}`,
                  label: t("table.markStatus", {
                    status: t(`status.${nextStatus}`),
                  }),
                  icon: <Tag aria-hidden="true" className="size-4" />,
                  variant: isDestructive ? "destructive" : "default",
                  onSelect: () => onRequestStatusTransition(order, nextStatus),
                };
              }),
            });
          }

          return (
            <DataTableRowActions
              ariaLabel={t("table.actionsForOrder", {
                externalOrderId: order.externalOrderId,
              })}
              primaryAction={{
                id: "inline-pack",
                label: t("table.goToPacking"),
                icon: <PackageCheck aria-hidden="true" className="size-3.5" />,
                href: `/packing?orderId=${encodeURIComponent(order.id)}`,
                hidden:
                  order.status !== OrderStatus.PAID &&
                  order.status !== OrderStatus.PACKED,
              }}
              secondaryAction={{
                id: "inline-label",
                label: t("detail.downloadLabel"),
                icon: <Download aria-hidden="true" className="size-3.5" />,
                href: shipment?.hasLabel
                  ? getShipmentLabelUrl(order.id)
                  : undefined,
                download: true,
                hidden: !shipment?.hasLabel,
              }}
              groups={groups}
            />
          );
        },
      }),
    ],
    [integrationNames, locale, onOpenOrder, onRequestStatusTransition, t],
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
        caption={t("table.caption")}
        captionId="orders-table-caption"
        getRowId={(row) => row.id}
        onRowClick={(order) => onOpenOrder(order.id)}
      />

      <DataTablePagination
        loadedCount={orders.length}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}
