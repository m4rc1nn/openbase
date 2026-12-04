"use client";

import type { ReactNode } from "react";
import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

export function isDestructiveOrderStatus(status: OrderStatus): boolean {
  return status === OrderStatus.CANCELLED || status === OrderStatus.RETURNED;
}

export function getPrimaryForwardOrderTransition(
  status: OrderStatus,
): OrderStatus | null {
  const allowed = ORDER_STATUS_TRANSITIONS[status];
  return allowed.find((next) => !isDestructiveOrderStatus(next)) ?? null;
}

export interface OrderStatusActionsProps {
  readonly order: OrderSummary;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
  readonly emptyContent?: ReactNode;
}

export function OrderStatusActions({
  order,
  onRequestStatusTransition,
  emptyContent,
}: OrderStatusActionsProps) {
  const t = useTranslations("orders");
  const allowedNext = ORDER_STATUS_TRANSITIONS[order.status];

  if (allowedNext.length === 0) {
    return emptyContent ? <>{emptyContent}</> : null;
  }

  const forwardTransitions = allowedNext.filter(
    (status) => !isDestructiveOrderStatus(status),
  );
  const destructiveTransitions = allowedNext.filter((status) =>
    isDestructiveOrderStatus(status),
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {forwardTransitions.map((nextStatus, index) => (
        <Button
          key={nextStatus}
          type="button"
          size="sm"
          variant={index === 0 ? "default" : "outline"}
          onClick={() => onRequestStatusTransition(order, nextStatus)}
        >
          {t("table.markStatus", {
            status: t(`status.${nextStatus}`),
          })}
        </Button>
      ))}
      {forwardTransitions.length > 0 && destructiveTransitions.length > 0 ? (
        <Separator orientation="vertical" className="mx-0.5 h-5" />
      ) : null}
      {destructiveTransitions.map((nextStatus) => (
        <Button
          key={nextStatus}
          type="button"
          size="sm"
          variant="outline"
          className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
          onClick={() => onRequestStatusTransition(order, nextStatus)}
        >
          {t("table.markStatus", {
            status: t(`status.${nextStatus}`),
          })}
        </Button>
      ))}
    </div>
  );
}
