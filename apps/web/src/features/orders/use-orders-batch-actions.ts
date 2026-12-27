"use client";

import { useCallback, useState } from "react";
import {
  extractOrderOperationalSignals,
  type OrderSummary,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/openbase/toast-provider";
import { useHumanError } from "@/lib/api/use-human-error";
import {
  fetchBatchShipmentLabelsPdf,
  fetchWzaProtocolPdf,
} from "@/lib/api/shipments";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { openPrintablePickingSheet } from "@/lib/print-picking-list";

function openOrDownloadPdf(blob: Blob, fallbackFilename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const opened = window.open(objectUrl, "_blank");
  if (opened) {
    opened.opener = null;
  } else {
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = fallbackFilename;
    link.click();
  }
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

export function useOrdersBatchActions(params: {
  readonly selectedOrders: readonly OrderSummary[];
  readonly onOpenWzaPickup: (orderIds: readonly string[]) => void;
}) {
  const { selectedOrders, onOpenWzaPickup } = params;
  const tOrders = useTranslations("orders");
  const { presentError } = useHumanError();
  const toast = useToast();
  const [isPrintingLabels, setIsPrintingLabels] = useState(false);

  const handlePrintBatchLabels = useCallback(async () => {
    const printableIds = selectedOrders
      .filter((order) => order.shipment?.hasLabel)
      .map((order) => order.id);
    if (printableIds.length === 0) {
      return;
    }

    setIsPrintingLabels(true);
    try {
      const { blob, mergedCount, skippedCount } =
        await fetchBatchShipmentLabelsPdf(printableIds, "inline");
      openOrDownloadPdf(blob, "etykiety-zbiorcze-100x150.pdf");
      if (skippedCount > 0) {
        toast.info(
          tOrders("toasts.batchLabelsPartialTitle"),
          tOrders("toasts.batchLabelsPartialDescription", {
            mergedCount,
            skippedCount,
          }),
        );
      }
    } catch (err) {
      toast.error(
        tOrders("toasts.batchLabelsFailedTitle"),
        presentError(err, { operationKind: "read" }).description,
      );
    } finally {
      setIsPrintingLabels(false);
    }
  }, [presentError, selectedOrders, tOrders, toast]);

  const handleDownloadWzaProtocol = useCallback(async () => {
    const orderIds = selectedOrders
      .filter((order) => Boolean(order.shipment))
      .map((order) => order.id);
    if (orderIds.length === 0) {
      return;
    }

    try {
      const blob = await fetchWzaProtocolPdf(orderIds, "inline");
      openOrDownloadPdf(blob, "protokol-nadania-wza.pdf");
    } catch (err: unknown) {
      toast.error(
        tOrders("batch.wzaProtocolFailedTitle"),
        presentError(err, { operationKind: "read" }).description,
      );
    }
  }, [presentError, selectedOrders, tOrders, toast]);

  const handleScheduleWzaPickup = useCallback(() => {
    const orderIds = selectedOrders
      .filter((order) => Boolean(order.shipment))
      .map((order) => order.id);
    if (orderIds.length > 0) {
      onOpenWzaPickup(orderIds);
    }
  }, [onOpenWzaPickup, selectedOrders]);

  const handlePrintPickingList = useCallback(() => {
    if (selectedOrders.length === 0) {
      return;
    }

    openPrintablePickingSheet({
      title: `${tOrders("batch.pickingListTitle")} (${selectedOrders.length})`,
      columns: [
        { header: tOrders("csv.orderId") },
        { header: tOrders("csv.customer") },
        { header: tOrders("csv.product") },
        { header: tOrders("csv.totalUnits"), align: "right", bold: true },
        { header: tOrders("csv.deliveryMethod") },
      ],
      rows: selectedOrders.map((order) => {
        const productText = order.primaryItem
          ? `${order.primaryItem.name}${
              (order.itemsCount ?? 1) > 1
                ? ` (+${(order.itemsCount ?? 1) - 1})`
                : ""
            }`
          : order.externalOrderId;
        const units = order.totalUnits ?? order.primaryItem?.quantity ?? 1;
        const delivery =
          order.deliveryMethod ??
          extractOrderOperationalSignals(order).deliveryMethod ??
          order.shipment?.carrier ??
          "—";
        return [
          order.externalOrderId,
          order.customerName,
          productText,
          String(units),
          delivery,
        ];
      }),
    });
  }, [selectedOrders, tOrders]);

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedOrders.length === 0) return;
    const csv = serializeCsv(selectedOrders, [
      { header: tOrders("csv.orderId"), accessor: (o) => o.externalOrderId },
      {
        header: tOrders("csv.status"),
        accessor: (o) => tOrders(`status.${o.status}`),
      },
      {
        header: tOrders("csv.paymentStatus"),
        accessor: (o) => tOrders(`paymentStatus.${o.paymentStatus}`),
      },
      { header: tOrders("csv.customer"), accessor: (o) => o.customerName },
      {
        header: tOrders("csv.buyerLogin"),
        accessor: (o) =>
          o.buyerLogin ?? extractOrderOperationalSignals(o).buyerLogin ?? "",
      },
      { header: tOrders("csv.email"), accessor: (o) => o.customerEmail },
      {
        header: tOrders("csv.product"),
        accessor: (o) => o.primaryItem?.name ?? "",
      },
      {
        header: tOrders("csv.itemsCount"),
        accessor: (o) => o.itemsCount ?? "",
      },
      {
        header: tOrders("csv.totalUnits"),
        accessor: (o) => o.totalUnits ?? "",
      },
      { header: tOrders("csv.totalGross"), accessor: (o) => o.totalGross },
      { header: tOrders("csv.currency"), accessor: (o) => o.currency },
      {
        header: tOrders("csv.deliveryMethod"),
        accessor: (o) =>
          o.deliveryMethod ??
          extractOrderOperationalSignals(o).deliveryMethod ??
          o.shipment?.carrier ??
          "",
      },
      {
        header: tOrders("csv.trackingNumber"),
        accessor: (o) => o.shipment?.trackingNumber ?? "",
      },
      {
        header: tOrders("csv.createdAt"),
        accessor: (o) => o.externalCreatedAt ?? o.createdAt,
      },
    ]);
    downloadCsv("openbase-zamowienia.csv", csv);
    toast.success(
      tOrders("toasts.exportedTitle"),
      tOrders("toasts.exportedDescription", { count: selectedOrders.length }),
    );
  }, [selectedOrders, tOrders, toast]);

  return {
    isPrintingLabels,
    handlePrintBatchLabels,
    handleDownloadWzaProtocol,
    handleScheduleWzaPickup,
    handlePrintPickingList,
    handleExportSelectedCsv,
  };
}
