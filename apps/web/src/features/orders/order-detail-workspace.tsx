"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { OrderStatus, type OrderSummary } from "@openbase/contracts";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ExternalLink,
  MapPin,
  Package,
  PackageCheck,
  RefreshCw,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapPaymentStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiProblemError } from "@/lib/api/errors";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { OrderHistoryTimeline } from "./order-history-timeline";
import { OrderItemsTable, getOrderItemCatalogHref } from "./order-items-table";
import { OrderSafetyBanners } from "./order-safety-banners";
import { OrderShippingPanel } from "./order-shipping-panel";
import { OrderStatusActions } from "./order-status-actions";
import { StatusTransitionDialog } from "./status-transition-dialog";
import {
  useIntegrationsFilterQuery,
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
} from "./use-orders-queries";

export type OrderDetailTab = "overview" | "items" | "shipping" | "history";

const OVERVIEW_PREVIEW_ITEMS_LIMIT = 3;

export function parseOrderDetailTab(raw: string | null): OrderDetailTab {
  if (raw === "items" || raw === "shipping" || raw === "history") {
    return raw;
  }
  return "overview";
}

export interface OrderDetailWorkspaceProps {
  readonly orderId: string;
}

export function OrderDetailWorkspace({ orderId }: OrderDetailWorkspaceProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname() ?? `/orders/${encodeURIComponent(orderId)}`;
  const searchParams = useSearchParams();

  const activeTab = parseOrderDetailTab(searchParams.get("tab"));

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

  const handleSelectTab = useCallback(
    (tab: OrderDetailTab) => {
      const next = new URLSearchParams(searchParams.toString());
      if (tab === "overview") {
        next.delete("tab");
      } else {
        next.set("tab", tab);
      }
      const query = next.toString();
      router.replace(query.length > 0 ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router, searchParams],
  );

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
        <Skeleton className="h-10 w-80 rounded-lg" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }

  if (detailQuery.error || !detailQuery.data) {
    const err = detailQuery.error;
    return (
      <div className="space-y-4">
        <Link
          href="/orders"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          <span>{tOrders("detail.backToOrders")}</span>
        </Link>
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
  const latestHistoryEntry =
    statusHistory.length > 0 ? statusHistory[statusHistory.length - 1] : null;
  const previewItems = items.slice(0, OVERVIEW_PREVIEW_ITEMS_LIMIT);
  const remainingItemsCount = Math.max(0, items.length - previewItems.length);

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/orders"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          <span>{tOrders("detail.backToOrders")}</span>
        </Link>
      </div>

      {/* Persistent Order Identity Header */}
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  translate="no"
                  className="font-mono text-lg font-semibold text-foreground"
                >
                  {order.externalOrderId}
                </h1>
                {integrationName ? (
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
                <a
                  href={getShipmentLabelUrl(order.id)}
                  download
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <Download aria-hidden="true" className="size-3.5" />
                  <span>
                    {tOrders("detail.downloadLabel")}
                    {shipment.labelFormat ? ` (${shipment.labelFormat})` : ""}
                  </span>
                </a>
              ) : null}
              {shipment?.trackingUrl ? (
                <a
                  href={shipment.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  <span>{tOrders("detail.trackAction")}</span>
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      <OrderSafetyBanners order={order} />

      {/* URL-synced workspace tabs */}
      <div
        role="tablist"
        aria-label={tOrders("detail.tabsAria")}
        className="flex flex-wrap items-center gap-1 border-b pb-2"
      >
        <Button
          type="button"
          role="tab"
          size="sm"
          variant={activeTab === "overview" ? "secondary" : "ghost"}
          aria-selected={activeTab === "overview"}
          onClick={() => handleSelectTab("overview")}
        >
          {tOrders("detail.tabs.overview")}
        </Button>
        <Button
          type="button"
          role="tab"
          size="sm"
          variant={activeTab === "items" ? "secondary" : "ghost"}
          aria-selected={activeTab === "items"}
          onClick={() => handleSelectTab("items")}
        >
          {tOrders("detail.tabs.items", { count: items.length })}
        </Button>
        <Button
          type="button"
          role="tab"
          size="sm"
          variant={activeTab === "shipping" ? "secondary" : "ghost"}
          aria-selected={activeTab === "shipping"}
          onClick={() => handleSelectTab("shipping")}
        >
          {tOrders("detail.tabs.shipping")}
        </Button>
        <Button
          type="button"
          role="tab"
          size="sm"
          variant={activeTab === "history" ? "secondary" : "ghost"}
          aria-selected={activeTab === "history"}
          onClick={() => handleSelectTab("history")}
        >
          {tOrders("detail.tabs.history", { count: statusHistory.length })}
        </Button>
      </div>

      {/* Tab Panels */}
      {activeTab === "overview" ? (
        <div role="tabpanel" className="grid gap-4 lg:grid-cols-2">
          {/* Left column: Concise Items Snapshot */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
              <CardTitle className="text-sm font-semibold">
                {tOrders("detail.overview.itemsSnapshotTitle", {
                  count: items.length,
                })}
              </CardTitle>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => handleSelectTab("items")}
              >
                {tOrders("detail.overview.viewAllItems")}
              </Button>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {previewItems.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {tOrders("detail.noLineItems")}
                </p>
              ) : (
                <ul className="divide-y">
                  {previewItems.map((item) => {
                    const catalogHref = getOrderItemCatalogHref(item);
                    return (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityThumbnail
                            src={item.imageUrl}
                            alt={item.name}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-foreground">
                              {item.name}
                            </div>
                            <div
                              translate="no"
                              className="truncate font-mono text-xs text-muted-foreground"
                            >
                              {catalogHref ? (
                                <Link
                                  href={catalogHref}
                                  className="underline-offset-4 hover:underline"
                                >
                                  {item.sku || "—"}
                                </Link>
                              ) : (
                                item.sku || "—"
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="text-sm font-medium">
                            {item.quantity} ×{" "}
                            {formatMoney(
                              item.unitPriceGross,
                              order.currency,
                              locale,
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {remainingItemsCount > 0 ? (
                <div className="border-t pt-2.5 text-xs text-muted-foreground">
                  {tOrders("detail.overview.moreItems", {
                    count: remainingItemsCount,
                  })}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Right column: Fulfillment Snapshot + Latest Activity */}
          <div className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Package
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                  <span>{tOrders("detail.overview.fulfillmentTitle")}</span>
                </CardTitle>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => handleSelectTab("shipping")}
                >
                  {tOrders("detail.overview.viewShippingDetails")}
                </Button>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">
                      {order.customerName}
                    </div>
                    <div className="text-muted-foreground">
                      {order.deliveryAddress.postalCode}{" "}
                      {order.deliveryAddress.city},{" "}
                      {order.deliveryAddress.countryCode}
                    </div>
                  </div>
                  {order.pickupPointId ? (
                    <Badge variant="outline" className="font-mono text-[11px]">
                      <MapPin aria-hidden="true" className="mr-1 size-3" />
                      <span translate="no">{order.pickupPointId}</span>
                    </Badge>
                  ) : null}
                </div>

                <div className="border-t pt-2.5">
                  {shipment ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">
                          {shipment.carrier}
                        </span>
                        <StatusBadge
                          label={
                            isKnownShipmentStatus(shipment.status)
                              ? tOrders(
                                  `detail.shipmentStatus.${shipment.status}`,
                                )
                              : shipment.status
                          }
                          tone={mapShipmentStatusTone(shipment.status)}
                          showDot={false}
                        />
                      </div>
                      <span
                        translate="no"
                        className="font-mono text-muted-foreground"
                      >
                        {shipment.trackingNumber}
                      </span>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">
                      {tOrders("detail.noShipmentYet")}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle className="text-sm font-semibold">
                  {tOrders("detail.overview.latestActivityTitle")}
                </CardTitle>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => handleSelectTab("history")}
                >
                  {tOrders("detail.overview.viewFullHistory", {
                    count: statusHistory.length,
                  })}
                </Button>
              </CardHeader>
              <CardContent className="text-xs">
                {latestHistoryEntry ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        label={tOrders(
                          `status.${latestHistoryEntry.previousStatus}`,
                        )}
                        tone={mapOrderStatusTone(
                          latestHistoryEntry.previousStatus,
                        )}
                        showDot={false}
                      />
                      <ArrowRight
                        aria-hidden="true"
                        className="size-3 text-muted-foreground"
                      />
                      <StatusBadge
                        label={tOrders(
                          `status.${latestHistoryEntry.newStatus}`,
                        )}
                        tone={mapOrderStatusTone(latestHistoryEntry.newStatus)}
                        showDot={false}
                      />
                      <span className="ml-auto text-muted-foreground tabular-nums">
                        {formatTimestamp(latestHistoryEntry.createdAt, locale)}
                      </span>
                    </div>
                    {latestHistoryEntry.reason ? (
                      <p className="text-foreground">
                        {tOrders("detail.reasonLine", {
                          reason: latestHistoryEntry.reason,
                        })}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    {tOrders("detail.noHistory")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : activeTab === "items" ? (
        <div role="tabpanel" className="space-y-3">
          <OrderItemsTable currency={order.currency} items={items} />
          <div className="flex items-center justify-end gap-4 px-1 text-sm tabular-nums">
            <span className="text-muted-foreground">
              {tOrders("table.itemsUnitsBadge", {
                items: items.length,
                units: totalUnits,
              })}
            </span>
            <span className="font-semibold text-foreground">
              {formatMoney(order.totalGross, order.currency, locale)}
            </span>
          </div>
        </div>
      ) : activeTab === "shipping" ? (
        <div role="tabpanel">
          <OrderShippingPanel order={order} shipment={shipment} />
        </div>
      ) : (
        <div role="tabpanel">
          <OrderHistoryTimeline statusHistory={statusHistory} />
        </div>
      )}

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
