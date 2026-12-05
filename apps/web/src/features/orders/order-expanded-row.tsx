"use client";

import { useState, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  extractOrderOperationalSignals,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import {
  ArrowUpRight,
  Download,
  MessageSquare,
  PackageCheck,
  Printer,
  RefreshCw,
} from "lucide-react";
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

const EXPANDED_TABS: readonly ExpandedOrderTab[] = [
  "items",
  "shipping",
  "history",
];

export interface OrderExpandedRowProps {
  readonly order: OrderSummary;
  readonly detailHref?: string;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderExpandedRow({
  order,
  detailHref,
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
  const signals = extractOrderOperationalSignals(resolvedOrder);
  const buyerMessage = resolvedOrder.buyerMessage ?? signals.buyerMessage;
  const resolvedDetailHref =
    detailHref ?? `/orders/${encodeURIComponent(resolvedOrder.id)}`;

  const itemsCount = detail ? items.length : (order.itemsCount ?? null);
  const tabIdPrefix = `expanded-order-${order.id}`;

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % EXPANDED_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex =
        (currentIndex - 1 + EXPANDED_TABS.length) % EXPANDED_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = EXPANDED_TABS.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = EXPANDED_TABS[nextIndex];
    if (!nextTab) {
      return;
    }
    setActiveTab(nextTab);
    const nextButton = document.getElementById(`${tabIdPrefix}-tab-${nextTab}`);
    nextButton?.focus();
  };

  return (
    <div className="space-y-3 px-4 py-3.5 text-sm">
      <OrderSafetyBanners order={resolvedOrder} />

      {buyerMessage ? (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-950 dark:text-amber-100"
        >
          <MessageSquare
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
          />
          <div>
            <span className="font-semibold">
              {tOrders("detail.buyerMessageHeading")}:{" "}
            </span>
            <span>{buyerMessage}</span>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
        <div
          role="tablist"
          aria-label={tOrders("expandedRow.tabsAria")}
          className="flex flex-wrap items-center gap-1"
        >
          {EXPANDED_TABS.map((tab, index) => {
            const isSelected = activeTab === tab;
            const label =
              tab === "items"
                ? itemsCount !== null
                  ? tOrders("expandedRow.tabs.itemsCount", {
                      count: itemsCount,
                    })
                  : tOrders("expandedRow.tabs.items")
                : tab === "shipping"
                  ? tOrders("expandedRow.tabs.shipping")
                  : detail
                    ? tOrders("expandedRow.tabs.historyCount", {
                        count: statusHistory.length,
                      })
                    : tOrders("expandedRow.tabs.history");

            return (
              <Button
                key={tab}
                id={`${tabIdPrefix}-tab-${tab}`}
                type="button"
                role="tab"
                size="sm"
                tabIndex={isSelected ? 0 : -1}
                variant={isSelected ? "secondary" : "ghost"}
                aria-selected={isSelected}
                aria-controls={`${tabIdPrefix}-panel-${tab}`}
                onClick={() => setActiveTab(tab)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {label}
              </Button>
            );
          })}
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
            <>
              <a
                href={getShipmentLabelUrl(resolvedOrder.id, "inline")}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Printer aria-hidden="true" className="size-3.5" />
                <span>{tOrders("detail.openToPrintLabel")}</span>
              </a>
              <a
                href={getShipmentLabelUrl(resolvedOrder.id, "attachment")}
                download
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                <Download aria-hidden="true" className="size-3.5" />
                <span>{tOrders("detail.downloadLabel")}</span>
              </a>
            </>
          ) : null}
          <Link
            href={resolvedDetailHref}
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
        <div
          id={`${tabIdPrefix}-panel-items`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-items`}
          className="space-y-3"
        >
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
        <div
          id={`${tabIdPrefix}-panel-shipping`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-shipping`}
        >
          <OrderShippingPanel
            order={resolvedOrder}
            shipment={resolvedShipment}
          />
        </div>
      ) : (
        <div
          id={`${tabIdPrefix}-panel-history`}
          role="tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-history`}
        >
          <OrderHistoryTimeline statusHistory={statusHistory} />
        </div>
      )}
    </div>
  );
}
