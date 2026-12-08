"use client";

import { useState, type KeyboardEvent } from "react";
import {
  extractOrderOperationalSignals,
  type OrderSummary,
} from "@openbase/contracts";
import { MessageSquare, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiProblemError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import { OrderHistoryTimeline } from "./order-history-timeline";
import { OrderItemsTable } from "./order-items-table";
import { OrderSafetyBanners } from "./order-safety-banners";
import { OrderShippingPanel } from "./order-shipping-panel";
import { useOrderDetailQuery } from "./use-orders-queries";

type ExpandedOrderTab = "items" | "shipping" | "history";

const EXPANDED_TABS: readonly ExpandedOrderTab[] = [
  "items",
  "shipping",
  "history",
];

export interface OrderExpandedRowProps {
  readonly order: OrderSummary;
}

export function OrderExpandedRow({ order }: OrderExpandedRowProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const [activeTab, setActiveTab] = useState<ExpandedOrderTab>("items");

  const detailQuery = useOrderDetailQuery(order.id);
  const detail = detailQuery.data;
  const resolvedOrder = detail?.order ?? order;
  const resolvedShipment = detail?.shipment ?? order.shipment ?? null;
  const items = detail?.items ?? [];
  const statusHistory = detail?.statusHistory ?? [];
  const signals = extractOrderOperationalSignals(resolvedOrder);
  const buyerMessage = resolvedOrder.buyerMessage ?? signals.buyerMessage;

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

      <div
        role="tablist"
        aria-label={tOrders("expandedRow.tabsAria")}
        className="flex items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-border/80"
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
            <button
              key={tab}
              id={`${tabIdPrefix}-tab-${tab}`}
              type="button"
              role="tab"
              tabIndex={isSelected ? 0 : -1}
              aria-selected={isSelected}
              aria-controls={`${tabIdPrefix}-panel-${tab}`}
              onClick={() => setActiveTab(tab)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                "relative inline-flex shrink-0 items-center rounded-t-md px-3 py-2 text-sm whitespace-nowrap transition-colors hover:bg-muted/40 after:pointer-events-none after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                isSelected
                  ? "text-foreground font-medium after:bg-primary"
                  : "text-muted-foreground hover:text-foreground after:bg-transparent hover:after:bg-border",
              )}
            >
              {label}
            </button>
          );
        })}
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
        >
          <OrderItemsTable
            currency={resolvedOrder.currency}
            items={items}
            order={resolvedOrder}
          />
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
