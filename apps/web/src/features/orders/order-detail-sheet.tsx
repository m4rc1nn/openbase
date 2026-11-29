"use client";

import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOrderStatusTone,
  mapPaymentStatusTone,
} from "@/components/openbase/status-badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import {
  OrderAddressesSection,
  OrderLineItemsSection,
  OrderShipmentSection,
  OrderStatusHistorySection,
} from "./order-detail-sections";
import { useOrderDetailQuery } from "./use-orders-queries";

export interface OrderDetailSheetProps {
  readonly orderId: string | null;
  readonly onClose: () => void;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderDetailSheet({
  orderId,
  onClose,
  onRequestStatusTransition,
}: OrderDetailSheetProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data, error, isPending, refetch } = useOrderDetailQuery(orderId);

  const order = data?.order;
  const allowedNext = order ? ORDER_STATUS_TRANSITIONS[order.status] : [];

  return (
    <Sheet
      open={Boolean(orderId)}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle translate="no" className="font-mono text-base">
            {order ? order.externalOrderId : tOrders("detail.fallbackTitle")}
          </SheetTitle>
          <SheetDescription>
            {order
              ? tOrders("detail.createdSubtitle", {
                  timestamp: formatTimestamp(
                    order.externalCreatedAt ?? order.createdAt,
                    locale,
                  ),
                })
              : tOrders("detail.fallbackDescription")}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 p-6">
          {isPending ? (
            <div aria-busy="true" className="space-y-4">
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-32 w-full rounded-lg" />
              <Skeleton className="h-40 w-full rounded-lg" />
            </div>
          ) : error ? (
            <ProblemAlert
              error={error}
              showIcon
              className="rounded-xl p-4 text-sm"
              title={
                isApiProblemError(error) && error.status === 404
                  ? tOrders("detail.notFoundTitle")
                  : isApiProblemError(error)
                    ? error.title
                    : tOrders("detail.loadErrorTitle")
              }
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void refetch();
                  }}
                >
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                  <span>{tCommon("retry")}</span>
                </Button>
              }
            />
          ) : data && order ? (
            <>
              <section
                aria-label={tOrders("detail.statusSectionLabel")}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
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
                  <span className="text-base font-semibold tabular-nums">
                    {formatMoney(order.totalGross, order.currency, locale)}
                  </span>
                </div>

                {allowedNext.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {allowedNext.map((nextStatus) => {
                      const isDestructive =
                        nextStatus === OrderStatus.CANCELLED ||
                        nextStatus === OrderStatus.RETURNED;
                      return (
                        <Button
                          key={nextStatus}
                          type="button"
                          size="sm"
                          variant={isDestructive ? "destructive" : "outline"}
                          onClick={() =>
                            onRequestStatusTransition(order, nextStatus)
                          }
                        >
                          {tOrders("table.markStatus", {
                            status: tOrders(`status.${nextStatus}`),
                          })}
                        </Button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {tOrders("detail.terminalNotice")}
                  </p>
                )}
              </section>

              <Separator />

              {data.shipment ? (
                <>
                  <OrderShipmentSection
                    orderId={order.id}
                    shipment={data.shipment}
                  />
                  <Separator />
                </>
              ) : null}

              <OrderAddressesSection order={order} />

              <Separator />

              <OrderLineItemsSection
                currency={order.currency}
                items={data.items}
              />

              <Separator />

              <OrderStatusHistorySection statusHistory={data.statusHistory} />
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
