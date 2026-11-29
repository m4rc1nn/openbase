"use client";

import {
  MAX_BATCH_ORDER_STATUS_UPDATE,
  OrderStatus,
  getAllowedBatchOrderTransitions,
  type OrderSummary,
} from "@openbase/contracts";
import { AlertCircle, Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableBulkBar } from "@/components/data-table";
import { Button } from "@/components/ui/button";

export interface BatchStatusBarProps {
  readonly selectedOrders: readonly OrderSummary[];
  readonly loadedCount?: number;
  readonly isPending: boolean;
  readonly onSelectTransition: (targetStatus: OrderStatus) => void;
  readonly onClearSelection: () => void;
  readonly onExportSelectedCsv?: () => void;
}

export function BatchStatusBar({
  selectedOrders,
  loadedCount,
  isPending,
  onSelectTransition,
  onClearSelection,
  onExportSelectedCsv,
}: BatchStatusBarProps) {
  const t = useTranslations("orders");
  const tTable = useTranslations("dataTable");

  if (selectedOrders.length === 0) {
    return null;
  }

  const exceedsBatchLimit =
    selectedOrders.length > MAX_BATCH_ORDER_STATUS_UPDATE;
  const allowedTransitions = getAllowedBatchOrderTransitions(
    selectedOrders.map((order) => order.status),
  );

  return (
    <DataTableBulkBar
      selectedCount={selectedOrders.length}
      loadedCount={loadedCount ?? selectedOrders.length}
      isPending={isPending}
      regionLabel={t("batch.regionLabel")}
      onClearSelection={onClearSelection}
      notice={
        exceedsBatchLimit ? (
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
        ) : null
      }
      primaryActions={
        !exceedsBatchLimit && allowedTransitions.length > 0
          ? allowedTransitions.map((targetStatus) => {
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
          : null
      }
      operationGroups={
        onExportSelectedCsv
          ? [
              {
                id: "export",
                items: [
                  {
                    id: "export-csv",
                    label: tTable("exportSelectedCsv"),
                    icon: <Download aria-hidden="true" className="size-4" />,
                    onSelect: onExportSelectedCsv,
                  },
                ],
              },
            ]
          : []
      }
    />
  );
}
