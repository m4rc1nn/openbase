"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import {
  extractOrderOperationalSignals,
  OrderStatus,
  parseOrderCompensationFailure,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type OrderSummary,
} from "@openbase/contracts";
import { Clock, FileText, MapPin, MessageSquare } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  createSelectionColumn,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapPaymentStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { getMarginToneClass } from "@/features/products/margin";
import { formatMoney, formatNumber, formatTimestamp } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { OrderRowActions } from "./order-row-actions";

const columnHelper = createColumnHelper<OrderSummary>();

const ACTIVE_DISPATCH_STATUSES = new Set<OrderStatus>([
  OrderStatus.NEW,
  OrderStatus.PAID,
  OrderStatus.PACKED,
]);

export interface OrdersTableProps {
  readonly orders: readonly OrderSummary[];
  readonly integrationNames: ReadonlyMap<string, string>;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly getDetailHref?: (order: OrderSummary) => string;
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
  pageSize,
  onPageSizeChange,
  getDetailHref,
  onRequestStatusTransition,
}: OrdersTableProps) {
  const t = useTranslations("orders");
  const locale = useLocale();
  const router = useRouter();
  const { user, features } = useAuth();
  const canViewMargin =
    features.purchaseCost && Boolean(user?.scopes.includes("analytics:read"));
  const data = useMemo(() => [...orders], [orders]);
  const showChannelBadge = integrationNames.size > 1;

  const columns = useMemo(
    () => [
      createSelectionColumn<OrderSummary>({
        selectAllAriaLabel: t("table.selectAll"),
        getRowAriaLabel: (order) =>
          t("table.selectOrder", { externalOrderId: order.externalOrderId }),
      }),
      columnHelper.accessor("externalOrderId", {
        header: t("table.columns.productOrder"),
        cell: ({ row }) => {
          const order = row.original;
          const integrationName = integrationNames.get(order.integrationId);
          const primaryItem = order.primaryItem ?? null;
          const itemsCount = order.itemsCount ?? (primaryItem ? 1 : 0);
          const totalUnits =
            order.totalUnits ?? (primaryItem ? primaryItem.quantity : 0);
          const extraItemsCount = Math.max(0, itemsCount - 1);

          return (
            <div className="flex min-w-0 max-w-72 items-start gap-2.5">
              <EntityThumbnail
                src={primaryItem?.imageUrl}
                alt={primaryItem?.name ?? order.externalOrderId}
                size="sm"
                className="mt-0.5"
              />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-foreground">
                    {primaryItem ? primaryItem.name : order.externalOrderId}
                  </span>
                  {totalUnits > 1 ? (
                    <Badge
                      variant="secondary"
                      className="border border-amber-500/40 bg-amber-500/15 px-1.5 py-0 text-xs font-semibold text-amber-900 tabular-nums dark:text-amber-200"
                    >
                      {t("table.unitsHighlight", { units: totalUnits })}
                    </Badge>
                  ) : totalUnits === 1 ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {t("table.unitsShort", { units: 1 })}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {primaryItem ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      {order.externalOrderId}
                    </span>
                  ) : null}
                  {extraItemsCount > 0 ? (
                    <Badge variant="outline" className="px-1.5 py-0 text-xs">
                      {t("table.moreItemsBadge", { count: extraItemsCount })}
                    </Badge>
                  ) : null}
                  {showChannelBadge && integrationName ? (
                    <Badge variant="secondary" className="px-1.5 py-0 text-xs">
                      {integrationName}
                    </Badge>
                  ) : null}
                </div>
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("customerName", {
        header: t("table.columns.customer"),
        cell: ({ row }) => {
          const order = row.original;
          const signals = extractOrderOperationalSignals(order);
          const buyerLogin = order.buyerLogin ?? signals.buyerLogin;
          const hasInvoice =
            order.hasInvoiceRequest ?? signals.hasInvoiceRequest;
          const hasMessage = order.hasBuyerMessage ?? signals.hasBuyerMessage;
          const buyerMessage = order.buyerMessage ?? signals.buyerMessage;

          return (
            <div className="min-w-0 max-w-52 space-y-1">
              <div className="truncate text-sm font-medium text-foreground">
                {order.customerName}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {buyerLogin ? `@${buyerLogin}` : order.customerEmail}
              </div>
              {hasInvoice || hasMessage ? (
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                  {hasInvoice ? (
                    <Badge
                      variant="outline"
                      className="gap-1 border-blue-500/30 bg-blue-500/10 px-1.5 py-0 text-xs font-medium text-blue-700 dark:text-blue-300"
                    >
                      <FileText aria-hidden="true" className="size-3" />
                      <span>{t("table.invoiceBadge")}</span>
                    </Badge>
                  ) : null}
                  {hasMessage ? (
                    <Badge
                      variant="outline"
                      title={buyerMessage ?? undefined}
                      className="gap-1 border-amber-500/40 bg-amber-500/15 px-1.5 py-0 text-xs font-medium text-amber-900 dark:text-amber-200"
                    >
                      <MessageSquare aria-hidden="true" className="size-3" />
                      <span>{t("table.buyerMessageBadge")}</span>
                    </Badge>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "delivery",
        header: t("table.columns.delivery"),
        cell: ({ row }) => {
          const order = row.original;
          const shipment = order.shipment;
          const signals = extractOrderOperationalSignals(order);
          const deliveryMethod = order.deliveryMethod ?? signals.deliveryMethod;

          return (
            <div className="min-w-0 max-w-48 space-y-1">
              <div className="truncate text-sm text-foreground">
                {deliveryMethod ??
                  shipment?.carrier ??
                  t("table.noDeliveryMethod")}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                {order.pickupPointId ? (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <MapPin aria-hidden="true" className="size-3 shrink-0" />
                    <span translate="no">{order.pickupPointId}</span>
                  </span>
                ) : null}
                {shipment ? (
                  <StatusBadge
                    label={
                      shipment.status === "CREATED" && shipment.hasLabel
                        ? t("table.labelReadyBadge")
                        : isKnownShipmentStatus(shipment.status)
                          ? t(`detail.shipmentStatus.${shipment.status}`)
                          : shipment.status
                    }
                    tone={mapShipmentStatusTone(shipment.status)}
                    showDot={false}
                    className="px-1.5 py-0 text-xs"
                  />
                ) : null}
              </div>
              {shipment?.trackingNumber ? (
                <div
                  translate="no"
                  className="truncate font-mono text-xs text-muted-foreground"
                >
                  {shipment.trackingNumber}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.accessor("status", {
        header: t("table.columns.statusPayment"),
        cell: ({ row }) => {
          const order = row.original;
          const status = order.status;
          const paymentStatus = order.paymentStatus;
          const conflict = parseOrderMarketplaceConflict(order.metadata);
          const compensationFailure = parseOrderCompensationFailure(
            order.metadata,
          );
          const cod = resolveCodAmountDue(order);

          return (
            <div className="min-w-0 max-w-52 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge
                  label={t(`status.${status}`)}
                  tone={mapOrderStatusTone(status)}
                />
                <span className="text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">
                  {formatMoney(order.totalGross, order.currency, locale)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {cod.isCod && cod.status === "RESOLVED" ? (
                  <StatusBadge
                    label={t("table.codAmountBadge", {
                      amount: formatMoney(cod.amount, cod.currency, locale),
                    })}
                    tone="warning"
                    showDot={false}
                    className="px-1.5 py-0 text-xs font-semibold"
                  />
                ) : cod.isCod && cod.status === "BLOCKED" ? (
                  <StatusBadge
                    label={t("table.codBlockedBadge")}
                    tone="danger"
                    showDot={false}
                    className="px-1.5 py-0 text-xs font-semibold"
                  />
                ) : (
                  <StatusBadge
                    label={t(`paymentStatus.${paymentStatus}`)}
                    tone={mapPaymentStatusTone(paymentStatus)}
                    showDot={false}
                    className="px-1.5 py-0 text-xs"
                  />
                )}
                {conflict ? (
                  <StatusBadge
                    label={t("table.conflictBadge")}
                    tone="danger"
                    showDot={false}
                    className="px-1.5 py-0 text-xs font-semibold"
                  />
                ) : null}
                {compensationFailure ? (
                  <StatusBadge
                    label={t("table.compensationBadge")}
                    tone="danger"
                    showDot={false}
                    className="px-1.5 py-0 text-xs font-semibold"
                  />
                ) : null}
              </div>
              {canViewMargin &&
              order.estimatedMargin &&
              order.estimatedMargin.status !== "UNAVAILABLE" ? (
                <div
                  title={t("detail.margin.disclaimer")}
                  className={cn(
                    "text-[11px] font-medium whitespace-nowrap tabular-nums",
                    getMarginToneClass(
                      order.estimatedMargin.estimatedProfit,
                      order.estimatedMargin.marginPercent,
                    ),
                  )}
                >
                  {(() => {
                    const m = order.estimatedMargin;
                    const amountStr = `${m.estimatedProfit > 0 ? "+" : ""}${formatMoney(
                      m.estimatedProfit,
                      order.currency,
                      locale,
                    )}`;
                    const label =
                      m.estimatedProfit < 0
                        ? m.marginPercent !== null
                          ? t("table.marginLoss", {
                              amount: amountStr,
                              percent: formatNumber(m.marginPercent, locale, {
                                maximumFractionDigits: 0,
                              }),
                            })
                          : t("table.marginLossNoPct", { amount: amountStr })
                        : m.marginPercent !== null
                          ? t("table.marginPositive", {
                              amount: amountStr,
                              percent: formatNumber(m.marginPercent, locale, {
                                maximumFractionDigits: 0,
                              }),
                            })
                          : t("table.marginPositiveNoPct", {
                              amount: amountStr,
                            });
                    return (
                      <>
                        <span>{label}</span>
                        {m.status === "PARTIAL" ? (
                          <span className="ml-1 font-normal text-muted-foreground">
                            {t("table.marginPartialSuffix", {
                              covered: m.coveredItemCount,
                              total: m.totalItemCount,
                            })}
                          </span>
                        ) : null}
                      </>
                    );
                  })()}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.accessor((row) => row.externalCreatedAt ?? row.createdAt, {
        id: "createdAt",
        header: t("table.columns.deadlineDate"),
        cell: ({ row, getValue }) => {
          const order = row.original;
          const signals = extractOrderOperationalSignals(order);
          const dispatchDeadline =
            order.dispatchDeadline ?? signals.dispatchDeadline;
          const showDeadline =
            Boolean(dispatchDeadline) &&
            ACTIVE_DISPATCH_STATUSES.has(order.status);
          const isOverdue =
            showDeadline &&
            dispatchDeadline !== null &&
            Date.parse(dispatchDeadline) < Date.now();

          return (
            <div className="space-y-1 whitespace-nowrap tabular-nums">
              {showDeadline && dispatchDeadline ? (
                <div
                  className={
                    isOverdue
                      ? "inline-flex items-center gap-1 rounded-md bg-red-500/10 px-1.5 py-0.5 text-xs font-semibold text-red-700 dark:text-red-300"
                      : "inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300"
                  }
                >
                  <Clock aria-hidden="true" className="size-3 shrink-0" />
                  <span>
                    {t("table.dispatchBy", {
                      timestamp: formatTimestamp(dispatchDeadline, locale),
                    })}
                  </span>
                </div>
              ) : null}
              <div className="text-xs text-muted-foreground">
                {formatTimestamp(getValue(), locale)}
              </div>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{t("table.columns.actions")}</span>
        ),
        cell: ({ row }) => (
          <OrderRowActions
            order={row.original}
            detailHref={getDetailHref?.(row.original)}
            onRequestStatusTransition={onRequestStatusTransition}
          />
        ),
      }),
    ],
    [
      canViewMargin,
      getDetailHref,
      integrationNames,
      locale,
      onRequestStatusTransition,
      showChannelBadge,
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
        getRowId={(row) => row.id}
        onRowClick={(order) =>
          router.push(
            getDetailHref
              ? getDetailHref(order)
              : `/orders/${encodeURIComponent(order.id)}`,
          )
        }
      />

      <DataTablePagination
        loadedCount={orders.length}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
        pageSize={pageSize}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
