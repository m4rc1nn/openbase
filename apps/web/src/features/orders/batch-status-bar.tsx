"use client";

import {
  MAX_BATCH_ORDER_STATUS_UPDATE,
  getAllowedBatchOrderTransitions,
  type OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import {
  AlertCircle,
  Download,
  FileText,
  Printer,
  Tag,
  Truck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTableBulkBar,
  type BulkOperationGroup,
  type BulkOperationItem,
} from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { isDestructiveOrderStatus } from "./order-status-actions";

export interface BatchStatusBarProps {
  readonly selectedOrders: readonly OrderSummary[];
  readonly loadedCount?: number;
  readonly isPending: boolean;
  readonly isPrintingLabels?: boolean;
  readonly onSelectTransition: (targetStatus: OrderStatus) => void;
  readonly onClearSelection: () => void;
  readonly onExportSelectedCsv?: () => void;
  readonly onPrintBatchLabels?: () => void;
  readonly onPrintPickingList?: () => void;
  readonly onDownloadWzaProtocol?: () => void;
  readonly onScheduleWzaPickup?: () => void;
}

export function BatchStatusBar({
  selectedOrders,
  loadedCount,
  isPending,
  isPrintingLabels = false,
  onSelectTransition,
  onClearSelection,
  onExportSelectedCsv,
  onPrintBatchLabels,
  onPrintPickingList,
  onDownloadWzaProtocol,
  onScheduleWzaPickup,
}: BatchStatusBarProps) {
  const t = useTranslations("orders");
  const tTable = useTranslations("dataTable");

  if (selectedOrders.length === 0) {
    return null;
  }

  const exceedsBatchLimit =
    selectedOrders.length > MAX_BATCH_ORDER_STATUS_UPDATE;
  const printableLabelCount = selectedOrders.filter(
    (order) => order.shipment?.hasLabel,
  ).length;
  const withShipmentCount = selectedOrders.filter((order) =>
    Boolean(order.shipment),
  ).length;
  const allowedTransitions = getAllowedBatchOrderTransitions(
    selectedOrders.map((order) => order.status),
  );
  const forwardTransitions = allowedTransitions.filter(
    (status) => !isDestructiveOrderStatus(status),
  );
  const destructiveTransitions = allowedTransitions.filter((status) =>
    isDestructiveOrderStatus(status),
  );

  const operationGroups: BulkOperationGroup[] = [];
  const printItems: BulkOperationItem[] = [];
  if (onPrintPickingList) {
    printItems.push({
      id: "print-picking-list",
      label: t("batch.printPickingList"),
      icon: <Printer aria-hidden="true" className="size-4" />,
      onSelect: onPrintPickingList,
    });
  }
  if (onDownloadWzaProtocol && withShipmentCount > 0) {
    printItems.push({
      id: "download-wza-protocol",
      label: t("batch.downloadWzaProtocol"),
      icon: <FileText aria-hidden="true" className="size-4" />,
      onSelect: onDownloadWzaProtocol,
    });
  }
  if (onScheduleWzaPickup && withShipmentCount > 0) {
    printItems.push({
      id: "schedule-wza-pickup",
      label: t("batch.scheduleWzaPickup"),
      icon: <Truck aria-hidden="true" className="size-4" />,
      onSelect: onScheduleWzaPickup,
    });
  }
  if (printItems.length > 0) {
    operationGroups.push({
      id: "print",
      items: printItems,
    });
  }
  if (onExportSelectedCsv) {
    operationGroups.push({
      id: "export",
      items: [
        {
          id: "export-csv",
          label: tTable("exportSelectedCsv"),
          icon: <Download aria-hidden="true" className="size-4" />,
          onSelect: onExportSelectedCsv,
        },
      ],
    });
  }
  if (!exceedsBatchLimit && destructiveTransitions.length > 0) {
    const destructiveItems: BulkOperationItem[] = destructiveTransitions.map(
      (targetStatus) => ({
        id: `batch-status-${targetStatus}`,
        label: t("batch.markStatus", {
          status: t(`status.${targetStatus}`),
        }),
        icon: <Tag aria-hidden="true" className="size-4" />,
        variant: "destructive",
        onSelect: () => onSelectTransition(targetStatus),
      }),
    );
    operationGroups.push({
      id: "destructive-status",
      label: t("table.changeStatus"),
      items: destructiveItems,
    });
  }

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
        <>
          {onPrintBatchLabels && printableLabelCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending || isPrintingLabels}
              onClick={onPrintBatchLabels}
            >
              <Printer aria-hidden="true" className="size-3.5" />
              <span>
                {isPrintingLabels
                  ? t("batch.printingLabels")
                  : t("batch.printLabels", { count: printableLabelCount })}
              </span>
            </Button>
          ) : null}
          {!exceedsBatchLimit && forwardTransitions.length > 0
            ? forwardTransitions.map((targetStatus, index) => (
                <Button
                  key={targetStatus}
                  type="button"
                  size="sm"
                  variant={index === 0 ? "default" : "outline"}
                  disabled={isPending}
                  onClick={() => onSelectTransition(targetStatus)}
                >
                  {t("batch.markStatus", {
                    status: t(`status.${targetStatus}`),
                  })}
                </Button>
              ))
            : null}
        </>
      }
      operationGroups={operationGroups}
    />
  );
}
