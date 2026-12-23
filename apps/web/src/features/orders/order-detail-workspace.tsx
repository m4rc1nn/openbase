"use client";

import { OrderSource } from "./order-source";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  extractOrderOperationalSignals,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import {
  Clock,
  Download,
  ExternalLink,
  MessageSquare,
  PackageCheck,
  Printer,
  RefreshCw,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { BackLink } from "@/components/openbase/back-link";
import { CopyableId } from "@/components/openbase/copyable-id";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOrderStatusTone,
  mapPaymentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiProblemError } from "@/lib/api/errors";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { toSafeExternalUrl } from "@/lib/safe-url";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { resolveSafeOrdersReturnHref } from "./filters";
import { OrderHistoryTimeline } from "./order-history-timeline";
import { OrderItemsTable } from "./order-items-table";
import { OrderSafetyBanners } from "@/components/orders/order-safety-banners";
import { OrderShippingPanel } from "./order-shipping-panel";
import { OrderStatusActions } from "./order-status-actions";
import { StatusTransitionDialog } from "./status-transition-dialog";
import {
  useIntegrationsFilterQuery,
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
} from "./use-orders-queries";

export interface OrderDetailWorkspaceProps {
  readonly orderId: string;
}

export function OrderDetailWorkspace({ orderId }: OrderDetailWorkspaceProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const paymentLabels: Record<string, string> = {
    transfer: locale === "pl" ? "Przelew" : "Bank transfer",
    cash: locale === "pl" ? "Gotówka" : "Cash",
    card: locale === "pl" ? "Karta" : "Card",
    cod: locale === "pl" ? "Pobranie" : "Cash on delivery",
  };
  const searchParams = useSearchParams();

  const backHref = useMemo(
    () => resolveSafeOrdersReturnHref(searchParams.get("returnTo")),
    [searchParams],
  );

  const detailQuery = useOrderDetailQuery(orderId);
  const integrationsQuery = useIntegrationsFilterQuery();
  const statusMutation = useUpdateOrderStatusMutation();

  const [pendingTargetStatus, setPendingTargetStatus] =
    useState<OrderStatus | null>(null);

  const integrationName = useMemo(() => {
    const targetIntegrationId = detailQuery.data?.order.integrationId;
    if (!targetIntegrationId) return null;
    const match = (integrationsQuery.data?.data ?? []).find(
      (item) => item.id === targetIntegrationId,
    );
    return match?.name ?? null;
  }, [detailQuery.data?.order.integrationId, integrationsQuery.data?.data]);

  const isAllegroOrder = useMemo(() => {
    const targetIntegrationId = detailQuery.data?.order.integrationId;
    if (!targetIntegrationId) return false;
    return (integrationsQuery.data?.data ?? []).some(
      (item) => item.id === targetIntegrationId && item.provider === "ALLEGRO",
    );
  }, [detailQuery.data?.order.integrationId, integrationsQuery.data?.data]);

  const handleRequestTransition = useCallback(
    (_order: OrderSummary, nextStatus: OrderStatus) => {
      statusMutation.reset();
      setPendingTargetStatus(nextStatus);
    },
    [statusMutation],
  );

  const handleConfirmTransition = useCallback(
    (reason?: string) => {
      if (!pendingTargetStatus) return;
      statusMutation.mutate(
        {
          orderId,
          payload: {
            status: pendingTargetStatus,
            ...(reason ? { reason } : {}),
          },
        },
        {
          onSuccess: () => {
            setPendingTargetStatus(null);
          },
        },
      );
    },
    [orderId, pendingTargetStatus, statusMutation],
  );

  if (detailQuery.isPending) {
    return (
      <div aria-busy="true" className="space-y-4">
        <span className="sr-only">{tOrders("detail.loadingWorkspace")}</span>
        <Skeleton className="h-36 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  if (detailQuery.error || !detailQuery.data) {
    const err = detailQuery.error;
    return (
      <div className="space-y-4">
        <BackLink href={backHref} label={tOrders("detail.backToOrders")} />
        <ProblemAlert
          error={err}
          showIcon
          className="rounded-xl p-4 text-sm"
          title={
            isApiProblemError(err) && err.status === 404
              ? tOrders("detail.notFoundTitle")
              : isApiProblemError(err)
                ? err.title
                : tOrders("detail.loadErrorTitle")
          }
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void detailQuery.refetch();
              }}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      </div>
    );
  }

  const { order, items, statusHistory } = detailQuery.data;
  const shipment = detailQuery.data.shipment ?? order.shipment ?? null;
  const totalUnits =
    order.totalUnits ?? items.reduce((sum, item) => sum + item.quantity, 0);
  const isPackable =
    order.status === OrderStatus.PAID || order.status === OrderStatus.PACKED;
  const signals = extractOrderOperationalSignals(order);
  const buyerLogin = order.buyerLogin ?? signals.buyerLogin;
  const buyerMessage = order.buyerMessage ?? signals.buyerMessage;
  const dispatchDeadline = order.dispatchDeadline ?? signals.dispatchDeadline;
  const showDeadline =
    Boolean(dispatchDeadline) &&
    (order.status === OrderStatus.NEW ||
      order.status === OrderStatus.PAID ||
      order.status === OrderStatus.PACKED);

  return (
    <div className="space-y-4">
      <div>
        <BackLink href={backHref} label={tOrders("detail.backToOrders")} />
      </div>

      {/* Persistent Order Identity Header */}
      <Card className="p-0">
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold text-foreground">
                  {order.customerName || order.externalOrderId}
                </h1>
                {buyerLogin ? (
                  <span className="text-xs text-muted-foreground">
                    @{buyerLogin}
                  </span>
                ) : null}
                {integrationName && order.metadata?.source !== "MANUAL" ? (
                  <Badge variant="secondary">{integrationName}</Badge>
                ) : null}
                <StatusBadge
                  label={tOrders(`status.${order.status}`)}
                  tone={mapOrderStatusTone(order.status)}
                />
                <StatusBadge
                  label={tOrders("detail.paymentBadge", {
                    status: tOrders(`paymentStatus.${order.paymentStatus}`),
                  })}
                  tone={mapPaymentStatusTone(order.paymentStatus)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                <OrderSource order={order} allegro={isAllegroOrder} />
                {order.metadata?.source === "MANUAL" ? (
                  <span>
                    {paymentLabels[String(order.metadata.paymentMethod)]}
                  </span>
                ) : (
                  <CopyableId value={order.externalOrderId} />
                )}
                <span>
                  {tOrders("detail.createdSubtitle", {
                    timestamp: formatTimestamp(
                      order.externalCreatedAt ?? order.createdAt,
                      locale,
                    ),
                  })}
                </span>
                <span>
                  {tOrders("detail.updatedSubtitle", {
                    timestamp: formatTimestamp(order.updatedAt, locale),
                  })}
                </span>
                <span>
                  {tOrders("table.itemsUnitsBadge", {
                    items: items.length,
                    units: totalUnits,
                  })}
                </span>
                {showDeadline && dispatchDeadline ? (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
                    <Clock aria-hidden="true" className="size-3.5" />
                    <span>
                      {tOrders("table.dispatchBy", {
                        timestamp: formatTimestamp(dispatchDeadline, locale),
                      })}
                    </span>
                  </span>
                ) : null}
              </div>
            </div>

            <div className="text-right">
              <div className="text-xs text-muted-foreground">
                {tOrders("table.columns.total")}
              </div>
              <div className="text-xl font-semibold text-foreground tabular-nums">
                {formatMoney(order.totalGross, order.currency, locale)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3.5">
            <OrderStatusActions
              order={order}
              onRequestStatusTransition={handleRequestTransition}
              emptyContent={
                <p className="text-xs text-muted-foreground">
                  {tOrders("detail.terminalNotice")}
                </p>
              }
            />

            <div className="flex flex-wrap items-center gap-2">
              {isPackable ? (
                <Link
                  href={`/packing?orderId=${encodeURIComponent(order.id)}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <PackageCheck aria-hidden="true" className="size-3.5" />
                  <span>{tOrders("table.goToPacking")}</span>
                </Link>
              ) : null}
              {shipment?.hasLabel ? (
                <>
                  <a
                    href={getShipmentLabelUrl(order.id, "inline")}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({
                      variant: "default",
                      size: "sm",
                    })}
                  >
                    <Printer aria-hidden="true" className="size-3.5" />
                    <span>{tOrders("detail.openToPrintLabel")}</span>
                  </a>
                  <a
                    href={getShipmentLabelUrl(order.id, "attachment")}
                    download
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    <Download aria-hidden="true" className="size-3.5" />
                    <span>
                      {tOrders("detail.downloadLabel")}
                      {shipment.labelFormat ? ` (${shipment.labelFormat})` : ""}
                    </span>
                  </a>
                </>
              ) : null}
              {(() => {
                const safeTrackingUrl = toSafeExternalUrl(
                  shipment?.trackingUrl,
                );
                return safeTrackingUrl ? (
                  <a
                    href={safeTrackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: "ghost", size: "sm" })}
                  >
                    <span>{tOrders("detail.trackAction")}</span>
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null;
              })()}
            </div>
          </div>
        </CardContent>
      </Card>

      <OrderSafetyBanners order={order} />

      {buyerMessage ? (
        <Card className="border-amber-500/40 bg-amber-500/10">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-amber-950 dark:text-amber-100">
              <MessageSquare
                aria-hidden="true"
                className="size-4 text-amber-700 dark:text-amber-300"
              />
              <span>{tOrders("detail.buyerMessageHeading")}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-amber-950 dark:text-amber-100">
            <p className="whitespace-pre-wrap">{buyerMessage}</p>
          </CardContent>
        </Card>
      ) : null}

      {/* Full Items Section */}
      <section
        aria-labelledby="order-detail-items-heading"
        className="space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="order-detail-items-heading"
            className="text-base font-semibold text-foreground"
          >
            {tOrders("detail.sections.items", { count: items.length })}
          </h2>
          <div className="text-sm tabular-nums text-muted-foreground">
            {tOrders("table.itemsUnitsBadge", {
              items: items.length,
              units: totalUnits,
            })}
          </div>
        </div>
        <OrderItemsTable
          currency={order.currency}
          items={items}
          order={order}
        />
      </section>

      {/* Full Customer, Delivery Address, Invoice & Shipment Section */}
      <section
        aria-labelledby="order-detail-shipping-heading"
        className="space-y-2.5"
      >
        <h2
          id="order-detail-shipping-heading"
          className="text-base font-semibold text-foreground"
        >
          {tOrders("detail.sections.deliveryAndInvoice")}
        </h2>
        <OrderShippingPanel order={order} shipment={shipment} />
      </section>

      {/* Full Status History Section */}
      <section
        aria-labelledby="order-detail-history-heading"
        className="space-y-2.5"
      >
        <h2
          id="order-detail-history-heading"
          className="text-base font-semibold text-foreground"
        >
          {tOrders("detail.sections.history", { count: statusHistory.length })}
        </h2>
        <OrderHistoryTimeline statusHistory={statusHistory} />
      </section>

      <StatusTransitionDialog
        open={Boolean(pendingTargetStatus)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingTargetStatus(null);
          }
        }}
        targetStatus={pendingTargetStatus}
        orderCount={1}
        orderLabel={order.externalOrderId}
        targetOrders={[order]}
        isPending={statusMutation.isPending}
        error={statusMutation.error}
        onConfirm={handleConfirmTransition}
      />
    </div>
  );
}
