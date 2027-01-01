export type InventoryMovementReasonKey =
  | "deliveryReceived"
  | "deliveryFromDraft"
  | "deliveryEdited"
  | "deliveryEditedLineAdded"
  | "deliveryEditedLineRemoved"
  | "deliveryDeleted"
  | "openingBalanceProduct"
  | "openingBalanceVariant"
  | "spreadsheetBulkEdit"
  | "openingBalanceFromOffer"
  | "initialStockFromAllegroOffer"
  | "initialStockFromMarketplaceOffer"
  | "inboundOrderCancelled"
  | "orderReservation"
  | "orderReservationSet"
  | "orderDispatched"
  | "orderQuantityReduction"
  | "orderItemVariantReassignment";

export type OrderHistoryReasonKey =
  | "orderImported"
  | "orderSynced"
  | "syncUpdatedStatus"
  | "conflictReported"
  | "shipmentCreated"
  | "shipmentMissingOnAllegro"
  | "parcelScannedInTransit"
  | "allPackagesDelivered"
  | "orderCancelledInOpenBase"
  | "orderBatchCancelledInOpenBase";

export type KnownOrderStatusKey =
  | "NEW"
  | "PAID"
  | "PACKED"
  | "DISPATCHED"
  | "DELIVERED"
  | "CANCELLED"
  | "RETURNED";

export type ReasonTranslator<TKey extends string> = (
  key: TKey,
  values?: Record<string, string | number>,
) => string;

function toKnownOrderStatusKey(status: string): KnownOrderStatusKey | null {
  switch (status) {
    case "NEW":
    case "PAID":
    case "PACKED":
    case "DISPATCHED":
    case "DELIVERED":
    case "CANCELLED":
    case "RETURNED":
      return status;
    default:
      return null;
  }
}

function translateOrderStatus(
  status: string,
  tStatus: (statusKey: KnownOrderStatusKey) => string,
): string {
  const known = toKnownOrderStatusKey(status);
  return known ? tStatus(known) : status;
}

/**
 * Translates known backend-generated English inventory movement reasons into
 * localized operator-facing Polish/English text. Custom operator notes pass
 * through untouched.
 */
export function formatInventoryMovementReason(
  rawReason: string | null | undefined,
  t: ReasonTranslator<InventoryMovementReasonKey>,
): string | null {
  if (!rawReason) {
    return null;
  }
  const trimmed = rawReason.trim();
  if (!trimmed) {
    return null;
  }

  // Delivery received from planned draft: "Delivery PZ/2026/0002 (from ZD/2026/0001)"
  const deliveryFromDraft = trimmed.match(
    /^Delivery\s+([^\s]+)\s+\(from\s+([^)]+)\)$/,
  );
  if (deliveryFromDraft?.[1] && deliveryFromDraft[2]) {
    return t("deliveryFromDraft", {
      number: deliveryFromDraft[1],
      draftNumber: deliveryFromDraft[2],
    });
  }

  // Delivery edits/deletions
  const deliveryEditedAdded = trimmed.match(
    /^Delivery\s+([^\s]+)\s+edited\s+\(line added\)$/,
  );
  if (deliveryEditedAdded?.[1]) {
    return t("deliveryEditedLineAdded", { number: deliveryEditedAdded[1] });
  }

  const deliveryEditedRemoved = trimmed.match(
    /^Delivery\s+([^\s]+)\s+edited\s+\(line removed\)$/,
  );
  if (deliveryEditedRemoved?.[1]) {
    return t("deliveryEditedLineRemoved", { number: deliveryEditedRemoved[1] });
  }

  const deliveryEdited = trimmed.match(/^Delivery\s+([^\s]+)\s+edited$/);
  if (deliveryEdited?.[1]) {
    return t("deliveryEdited", { number: deliveryEdited[1] });
  }

  const deliveryDeleted = trimmed.match(/^Delivery\s+([^\s]+)\s+deleted$/);
  if (deliveryDeleted?.[1]) {
    return t("deliveryDeleted", { number: deliveryDeleted[1] });
  }

  const deliveryReceived = trimmed.match(/^Delivery\s+([^\s]+)$/);
  if (deliveryReceived?.[1]) {
    return t("deliveryReceived", { number: deliveryReceived[1] });
  }

  // Creation / bulk edit opening balances
  if (
    trimmed === "Opening balance on product creation" ||
    trimmed === "Initial stock on product creation"
  ) {
    return t("openingBalanceProduct");
  }
  if (
    trimmed === "Opening balance on variant creation" ||
    trimmed === "Initial stock on variant creation"
  ) {
    return t("openingBalanceVariant");
  }
  if (trimmed === "Spreadsheet bulk edit") {
    return t("spreadsheetBulkEdit");
  }

  // Marketplace offer initialization
  const initFromOffer = trimmed.match(
    /^Opening balance initialized from marketplace offer\s+(.+)$/,
  );
  if (initFromOffer?.[1]) {
    return t("openingBalanceFromOffer", { offerId: initFromOffer[1] });
  }
  const importFromAllegro = trimmed.match(
    /^Initial stock imported from Allegro offer\s+(.+)$/,
  );
  if (importFromAllegro?.[1]) {
    return t("initialStockFromAllegroOffer", { offerId: importFromAllegro[1] });
  }
  const importFromMarketplace = trimmed.match(
    /^Initial stock imported from\s+(.+?)\s+offer\s+(.+)$/,
  );
  if (importFromMarketplace?.[1] && importFromMarketplace[2]) {
    return t("initialStockFromMarketplaceOffer", {
      channel: importFromMarketplace[1],
      offerId: importFromMarketplace[2],
    });
  }

  // Order-related stock movements
  if (trimmed === "Inbound marketplace order cancelled.") {
    return t("inboundOrderCancelled");
  }

  const orderReservationSet = trimmed.match(
    /^Order reservation\s+\(([^,]+),\s*set\s+([^)]+)\)$/,
  );
  if (orderReservationSet?.[1] && orderReservationSet[2]) {
    return t("orderReservationSet", {
      orderId: orderReservationSet[1],
      bundleSku: orderReservationSet[2],
    });
  }

  const orderReservation = trimmed.match(/^Order reservation\s+\(([^)]+)\)$/);
  if (orderReservation?.[1]) {
    return t("orderReservation", { orderId: orderReservation[1] });
  }

  const orderDispatched = trimmed.match(/^Order dispatched\s+\(([^)]+)\)$/);
  if (orderDispatched?.[1]) {
    return t("orderDispatched", { orderId: orderDispatched[1] });
  }

  const orderQtyReduction = trimmed.match(
    /^Order quantity reduction\s+\(([^)]+)\)$/,
  );
  if (orderQtyReduction?.[1]) {
    return t("orderQuantityReduction", { orderId: orderQtyReduction[1] });
  }

  const orderVariantReassign = trimmed.match(
    /^Order item variant reassignment\s+\(([^)]+)\)$/,
  );
  if (orderVariantReassign?.[1]) {
    return t("orderItemVariantReassignment", {
      orderId: orderVariantReassign[1],
    });
  }

  return trimmed;
}

/**
 * Translates known backend-generated English order status history reasons into
 * localized operator-facing Polish/English text. Custom operator notes pass
 * through untouched.
 */
export function formatOrderHistoryReason(
  rawReason: string | null | undefined,
  t: ReasonTranslator<OrderHistoryReasonKey>,
  tStatus: (statusKey: KnownOrderStatusKey) => string,
): string | null {
  if (!rawReason) {
    return null;
  }
  const trimmed = rawReason.trim();
  if (!trimmed) {
    return null;
  }

  // "Order imported from Allegro with status PAID (marketplace status: READY_FOR_PROCESSING)."
  const importedWithMeta = trimmed.match(
    /^Order imported from\s+(.+?)\s+with status\s+([A-Z_]+)(?:\s+\(marketplace status:\s*([^)]+)\))?\.$/,
  );
  if (importedWithMeta?.[1] && importedWithMeta[2]) {
    const channel = importedWithMeta[1];
    const status = translateOrderStatus(importedWithMeta[2], tStatus);
    return t("orderImported", { channel, status });
  }

  // "Order synced from Allegro with status PAID (marketplace status: ...)."
  const syncedWithMeta = trimmed.match(
    /^Order synced from\s+(.+?)\s+with status\s+([A-Z_]+)(?:\s+\(marketplace status:\s*([^)]+)\))?\.$/,
  );
  if (syncedWithMeta?.[1] && syncedWithMeta[2]) {
    const channel = syncedWithMeta[1];
    const status = translateOrderStatus(syncedWithMeta[2], tStatus);
    return t("orderSynced", { channel, status });
  }

  // "Allegro sync updated status from PAID to DISPATCHED."
  const syncUpdated = trimmed.match(
    /^(.+?)\s+sync updated status from\s+([A-Z_]+)\s+to\s+([A-Z_]+)\.$/,
  );
  if (syncUpdated?.[1] && syncUpdated[2] && syncUpdated[3]) {
    return t("syncUpdatedStatus", {
      channel: syncUpdated[1],
      fromStatus: translateOrderStatus(syncUpdated[2], tStatus),
      toStatus: translateOrderStatus(syncUpdated[3], tStatus),
    });
  }

  // "Allegro reported CANCELLED while order was already DISPATCHED."
  const conflictReported = trimmed.match(
    /^(.+?)\s+reported\s+([A-Z_]+)\s+while order was already\s+([A-Z_]+)\.$/,
  );
  if (conflictReported?.[1] && conflictReported[2] && conflictReported[3]) {
    return t("conflictReported", {
      channel: conflictReported[1],
      incomingStatus: translateOrderStatus(conflictReported[2], tStatus),
      existingStatus: translateOrderStatus(conflictReported[3], tStatus),
    });
  }

  // "Shipment 123 created via InPost"
  const shipmentCreated = trimmed.match(
    /^Shipment\s+([^\s]+)\s+created via\s+(.+)$/,
  );
  if (shipmentCreated?.[1] && shipmentCreated[2]) {
    return t("shipmentCreated", {
      shipmentId: shipmentCreated[1],
      carrier: shipmentCreated[2],
    });
  }

  if (trimmed === "Shipment no longer present on Allegro checkout form.") {
    return t("shipmentMissingOnAllegro");
  }
  if (trimmed === "Parcel scanned in transit by carrier.") {
    return t("parcelScannedInTransit");
  }
  if (trimmed === "All packages delivered according to carrier tracking.") {
    return t("allPackagesDelivered");
  }
  if (trimmed === "Order cancelled in OpenBase") {
    return t("orderCancelledInOpenBase");
  }
  if (trimmed === "Order batch-cancelled in OpenBase") {
    return t("orderBatchCancelledInOpenBase");
  }

  return trimmed;
}
