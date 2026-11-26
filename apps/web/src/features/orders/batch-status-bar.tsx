"use client";

import {
  MAX_BATCH_ORDER_STATUS_UPDATE,
  OrderStatus,
  getAllowedBatchOrderTransitions,
  type OrderSummary,
} from "@openbase/contracts";
import { AlertCircle, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export interface BatchStatusBarProps {
  readonly selectedOrders: readonly OrderSummary[];
  readonly isPending: boolean;
  readonly onSelectTransition: (targetStatus: OrderStatus) => void;
  readonly onClearSelection: () => void;
}

export function BatchStatusBar({
  selectedOrders,
  isPending,
  onSelectTransition,
  onClearSelection,
}: BatchStatusBarProps) {
  const t = useTranslations("orders");

  if (selectedOrders.length === 0) {
    return null;
  }

  const exceedsBatchLimit =
    selectedOrders.length > MAX_BATCH_ORDER_STATUS_UPDATE;
  const allowedTransitions = getAllowedBatchOrderTransitions(
    selectedOrders.map((order) => order.status),
  );

  return (
    <div
      role="region"
      aria-label={t("batch.regionLabel")}
      className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/95 px-4 py-3 shadow-md backdrop-blur supports-[backdrop-filter]:bg-card/85"
    >
      <div className="flex items-center gap-3">
        <span className="text-sm font-medium text-foreground tabular-nums">
          {t("batch.selectedCount", { count: selectedOrders.length })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClearSelection}
          disabled={isPending}
        >
          <X aria-hidden="true" className="size-3.5" />
          <span>{t("batch.clearSelection")}</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {exceedsBatchLimit ? (
          <span
            role="status"
            className="flex items-center gap-1.5 text-xs text-destructive"
          >
            <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              {t("batch.limitExceeded", {
                limit: MAX_BATCH_ORDER_STATUS_UPDATE,
              })}
            </span>
          </span>
        ) : allowedTransitions.length === 0 ? (
          <span role="status" className="text-xs text-muted-foreground">
            {t("batch.noCommonTransition")}
          </span>
        ) : (
          allowedTransitions.map((targetStatus) => {
            const isDestructive =
              targetStatus === OrderStatus.CANCELLED ||
              targetStatus === OrderStatus.RETURNED;

            return (
              <Button
                key={targetStatus}
                type="button"
                size="sm"
                variant={isDestructive ? "destructive" : "default"}
                disabled={isPending}
                onClick={() => onSelectTransition(targetStatus)}
              >
                {t("batch.markStatus", {
                  status: t(`status.${targetStatus}`),
                })}
              </Button>
            );
          })
        )}
      </div>
    </div>
  );
}
