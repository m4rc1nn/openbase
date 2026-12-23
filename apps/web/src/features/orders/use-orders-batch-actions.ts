"use client";

import { useCallback, useState } from "react";
import {
  extractOrderOperationalSignals,
  type OrderSummary,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/openbase/toast-provider";
import { isApiProblemError } from "@/lib/api/errors";
import {
  fetchBatchShipmentLabelsPdf,
  fetchWzaProtocolPdf,
} from "@/lib/api/shipments";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";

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

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function useOrdersBatchActions(params: {
  readonly selectedOrders: readonly OrderSummary[];
  readonly onOpenWzaPickup: (orderIds: readonly string[]) => void;
}) {
  const { selectedOrders, onOpenWzaPickup } = params;
  const tOrders = useTranslations("orders");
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
        isApiProblemError(err)
          ? (err.detail ?? err.title)
          : err instanceof Error
            ? err.message
            : "",
      );
    } finally {
      setIsPrintingLabels(false);
    }
  }, [selectedOrders, tOrders, toast]);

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
        isApiProblemError(err)
          ? (err.detail ?? err.title)
          : err instanceof Error
            ? err.message
            : tOrders("batch.wzaProtocolFailedFallback"),
      );
    }
  }, [selectedOrders, tOrders, toast]);

  const handleScheduleWzaPickup = useCallback(() => {
    const orderIds = selectedOrders
      .filter((order) => Boolean(order.shipment))
      .map((order) => order.id);
    if (orderIds.length > 0) {
      onOpenWzaPickup(orderIds);
    }
  }, [onOpenWzaPickup, selectedOrders]);

  const handlePrintPickingList = useCallback(() => {
    if (selectedOrders.length === 0 || typeof window === "undefined") {
      return;
    }

    const rowsHtml = selectedOrders
      .map((order) => {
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
        return `<tr>
          <td>${order.orderNumber ? `#${order.orderNumber}` : escapeHtml(order.externalOrderId)}</td>
          <td>${escapeHtml(order.customerName)}</td>
          <td>${escapeHtml(productText)}</td>
          <td style="text-align:right;font-weight:700">${units}</td>
          <td>${escapeHtml(delivery)}</td>
        </tr>`;
      })
      .join("");

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      return;
    }
    printWindow.opener = null;
    printWindow.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(tOrders("batch.pickingListTitle"))}</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; color: #111; }
    h1 { font-size: 18px; margin-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #ccc; padding: 8px; text-align: left; }
    th { background: #f4f4f5; }
  </style>
</head>
<body>
  <h1>${escapeHtml(tOrders("batch.pickingListTitle"))} (${selectedOrders.length})</h1>
  <table>
    <thead>
      <tr>
        <th>${escapeHtml(tOrders("csv.orderId"))}</th>
        <th>${escapeHtml(tOrders("csv.customer"))}</th>
        <th>${escapeHtml(tOrders("csv.product"))}</th>
        <th>${escapeHtml(tOrders("csv.totalUnits"))}</th>
        <th>${escapeHtml(tOrders("csv.deliveryMethod"))}</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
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
