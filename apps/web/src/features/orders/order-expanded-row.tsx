"use client";

import { useState } from "react";
import Link from "next/link";
import { OrderStatus, type OrderSummary } from "@openbase/contracts";
import { ArrowUpRight, Download, PackageCheck, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiProblemError } from "@/lib/api/errors";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { OrderHistoryTimeline } from "./order-history-timeline";
import { OrderItemsTable } from "./order-items-table";
import { OrderSafetyBanners } from "./order-safety-banners";
import { OrderShippingPanel } from "./order-shipping-panel";
import { OrderStatusActions } from "./order-status-actions";
import { useOrderDetailQuery } from "./use-orders-queries";

type ExpandedOrderTab = "items" | "shipping" | "history";

export interface OrderExpandedRowProps {
  readonly order: OrderSummary;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderExpandedRow({
  order,
  onRequestStatusTransition,
}: OrderExpandedRowProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const [activeTab, setActiveTab] = useState<ExpandedOrderTab>("items");

  const detailQuery = useOrderDetailQuery(order.id);
  const detail = detailQuery.data;
  const resolvedOrder = detail?.order ?? order;
  const resolvedShipment = detail?.shipment ?? order.shipment ?? null;
  const items = detail?.items ?? [];
  const statusHistory = detail?.statusHistory ?? [];
  const isPackable =
    resolvedOrder.status === OrderStatus.PAID ||
    resolvedOrder.status === OrderStatus.PACKED;

  const itemsCount = detail ? items.length : (order.itemsCount ?? null);

  return (
    <div className="space-y-3 px-4 py-3.5 text-sm">
      <OrderSafetyBanners order={resolvedOrder} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
        <div
          role="tablist"
          aria-label={tOrders("expandedRow.tabsAria")}
          className="flex flex-wrap items-center gap-1"
        >
          <Button
            type="button"
            role="tab"
            size="sm"
            variant={activeTab === "items" ? "secondary" : "ghost"}
            aria-selected={activeTab === "items"}
            onClick={() => setActiveTab("items")}
          >
            {itemsCount !== null
              ? tOrders("expandedRow.tabs.itemsCount", { count: itemsCount })
              : tOrders("expandedRow.tabs.items")}
          </Button>
          <Button
            type="button"
            role="tab"
            size="sm"
            variant={activeTab === "shipping" ? "secondary" : "ghost"}
            aria-selected={activeTab === "shipping"}
            onClick={() => setActiveTab("shipping")}
          >
            {tOrders("expandedRow.tabs.shipping")}
          </Button>
          <Button
            type="button"
            role="tab"
            size="sm"
            variant={activeTab === "history" ? "secondary" : "ghost"}
            aria-selected={activeTab === "history"}
            onClick={() => setActiveTab("history")}
          >
            {detail
              ? tOrders("expandedRow.tabs.historyCount", {
                  count: statusHistory.length,
                })
              : tOrders("expandedRow.tabs.history")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isPackable ? (
            <Link
              href={`/packing?orderId=${encodeURIComponent(resolvedOrder.id)}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <PackageCheck aria-hidden="true" className="size-3.5" />
              <span>{tOrders("table.goToPacking")}</span>
            </Link>
          ) : null}
          {resolvedShipment?.hasLabel ? (
            <a
              href={getShipmentLabelUrl(resolvedOrder.id)}
              download
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download aria-hidden="true" className="size-3.5" />
              <span>{tOrders("detail.downloadLabel")}</span>
            </a>
          ) : null}
          <Link
            href={`/orders/${encodeURIComponent(resolvedOrder.id)}`}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <span>{tOrders("expandedRow.openOrderDetails")}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </Link>
        </div>
      </div>

      {detailQuery.isPending ? (
        <div aria-busy="true" className="space-y-2">
          <span className="sr-only">{tOrders("expandedRow.loading")}</span>
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-24 w-full rounded-lg" />
        </div>
      ) : detailQuery.error ? (
        <ProblemAlert
          error={detailQuery.error}
          showIcon
          className="rounded-xl p-3 text-xs"
          title={
            isApiProblemError(detailQuery.error) &&
            detailQuery.error.status === 404
              ? tOrders("detail.notFoundTitle")
              : isApiProblemError(detailQuery.error)
                ? detailQuery.error.title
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
      ) : activeTab === "items" ? (
        <div role="tabpanel" className="space-y-3">
          <OrderItemsTable currency={resolvedOrder.currency} items={items} />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <OrderStatusActions
              order={resolvedOrder}
              onRequestStatusTransition={onRequestStatusTransition}
              emptyContent={
                <span className="text-xs text-muted-foreground">
                  {tOrders("detail.terminalNotice")}
                </span>
              }
            />
          </div>
        </div>
      ) : activeTab === "shipping" ? (
        <div role="tabpanel">
          <OrderShippingPanel
            order={resolvedOrder}
            shipment={resolvedShipment}
          />
        </div>
      ) : (
        <div role="tabpanel">
          <OrderHistoryTimeline statusHistory={statusHistory} />
        </div>
      )}
    </div>
  );
}
