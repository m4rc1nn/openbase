"use client";

import { useMemo, type ReactNode } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import {
  parseOrderCompensationFailure,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  createExpandColumn,
  createSelectionColumn,
} from "@/components/data-table";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapPaymentStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { OrderRowActions } from "./order-row-actions";

const columnHelper = createColumnHelper<OrderSummary>();

export interface OrdersTableProps {
  readonly orders: readonly OrderSummary[];
  readonly integrationNames: ReadonlyMap<string, string>;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly expandedOrderId: string | null;
  readonly onToggleExpand: (orderId: string) => void;
  readonly renderExpandedRow?: (order: OrderSummary) => ReactNode;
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
  expandedOrderId,
  onToggleExpand,
  renderExpandedRow,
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
      createExpandColumn<OrderSummary>({
        headerLabel: t("table.expandColumn"),
        isRowExpanded: (order) => expandedOrderId === order.id,
        onToggleExpand: (order) => onToggleExpand(order.id),
        getControlsId: (order) => `order-details-${order.id}`,
        getAriaLabel: (order, expanded) =>
          expanded
            ? t("table.collapseOrder", {
                externalOrderId: order.externalOrderId,
              })
            : t("table.expandOrder", {
                externalOrderId: order.externalOrderId,
              }),
      }),
      columnHelper.accessor("externalOrderId", {
        header: t("table.columns.order"),
        cell: ({ row }) => {
          const order = row.original;
          const integrationName = integrationNames.get(order.integrationId);
          const hasItemCounts =
            typeof order.itemsCount === "number" && order.itemsCount > 0;

          return (
            <div className="min-w-0 max-w-56 space-y-0.5">
              <div
                translate="no"
                className="truncate font-mono text-sm font-medium text-foreground"
              >
                {order.externalOrderId}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {integrationName ? (
                  <Badge
                    variant="secondary"
                    className="px-1.5 py-0 text-[10px]"
                  >
                    {integrationName}
                  </Badge>
                ) : null}
                {hasItemCounts ? (
                  <Badge
                    variant="outline"
                    className="px-1.5 py-0 text-[10px] tabular-nums"
                  >
                    {typeof order.totalUnits === "number"
                      ? t("table.itemsUnitsBadge", {
                          items: order.itemsCount ?? 0,
                          units: order.totalUnits,
                        })
                      : t("table.itemsBadge", {
                          items: order.itemsCount ?? 0,
                        })}
                  </Badge>
                ) : null}
              </div>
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
        cell: ({ row }) => {
          const order = row.original;
          const status = order.status;
          const conflict = parseOrderMarketplaceConflict(order.metadata);
          const compensationFailure = parseOrderCompensationFailure(
            order.metadata,
          );
          return (
            <div className="flex flex-col items-start gap-1">
              <StatusBadge
                label={t(`status.${status}`)}
                tone={mapOrderStatusTone(status)}
              />
              {conflict ? (
                <StatusBadge
                  label={t("table.conflictBadge")}
                  tone="danger"
                  showDot={false}
                  className="px-1.5 py-0 text-[10px]"
                />
              ) : null}
              {compensationFailure ? (
                <StatusBadge
                  label={t("table.compensationBadge")}
                  tone="danger"
                  showDot={false}
                  className="px-1.5 py-0 text-[10px]"
                />
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.accessor("paymentStatus", {
        header: t("table.columns.payment"),
        cell: ({ row }) => {
          const order = row.original;
          const paymentStatus = order.paymentStatus;
          const cod = resolveCodAmountDue(order);
          return (
            <div className="flex flex-col items-start gap-1">
              <StatusBadge
                label={t(`paymentStatus.${paymentStatus}`)}
                tone={mapPaymentStatusTone(paymentStatus)}
              />
              {cod.isCod && cod.status === "RESOLVED" ? (
                <StatusBadge
                  label={t("table.codAmountBadge", {
                    amount: formatMoney(cod.amount, cod.currency, locale),
                  })}
                  tone="warning"
                  showDot={false}
                  className="px-1.5 py-0 text-[10px]"
                />
              ) : cod.isCod && cod.status === "BLOCKED" ? (
                <StatusBadge
                  label={t("table.codBlockedBadge")}
                  tone="danger"
                  showDot={false}
                  className="px-1.5 py-0 text-[10px]"
                />
              ) : null}
            </div>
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
          <div className="text-right font-medium whitespace-nowrap tabular-nums">
            {formatMoney(
              row.original.totalGross,
              row.original.currency,
              locale,
            )}
          </div>
        ),
      }),
      columnHelper.accessor((row) => row.externalCreatedAt ?? row.createdAt, {
        id: "createdAt",
        header: t("table.columns.created"),
        cell: ({ getValue }) => (
          <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {formatTimestamp(getValue(), locale)}
          </span>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{t("table.columns.actions")}</span>
        ),
        cell: ({ row }) => (
          <OrderRowActions
            order={row.original}
            onRequestStatusTransition={onRequestStatusTransition}
          />
        ),
      }),
    ],
    [
      expandedOrderId,
      integrationNames,
      locale,
      onRequestStatusTransition,
      onToggleExpand,
      t,
    ],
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
        expandedRowId={expandedOrderId}
        getRowId={(row) => row.id}
        getExpandedPanelId={(rowId) => `order-details-${rowId}`}
        onRowClick={(order) => onToggleExpand(order.id)}
        renderExpandedRow={renderExpandedRow}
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
