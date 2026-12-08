/**
 * Provider-agnostic carrier tracking status normalization.
 * Maps normalized carrier tracking codes (from Allegro, InPost, DPD, etc.)
 * into internal OpenBase shipment statuses.
 */
export const IN_TRANSIT_TRACKING_STATUSES: ReadonlySet<string> = new Set([
  "IN_TRANSIT",
  "RELEASED_FOR_DELIVERY",
  "AVAILABLE_FOR_PICKUP",
  "NOTICE_LEFT",
  "ISSUE",
  "DISPATCHED_BY_SENDER",
  "COLLECTED_FROM_SENDER",
  "TAKEN_BY_COURIER",
  "OUT_FOR_DELIVERY",
  "READY_TO_PICKUP",
]);

export function mapCarrierTrackingToShipmentStatus(
  currentShipmentStatus: string,
  trackingCode: string,
  isDelivered: boolean,
): "IN_TRANSIT" | "DELIVERED" | null {
  if (
    currentShipmentStatus === "DELIVERED" ||
    currentShipmentStatus === "CANCELLED"
  ) {
    return null;
  }

  const normalized = trackingCode.trim().toUpperCase();
  if (isDelivered || normalized === "DELIVERED") {
    return "DELIVERED";
  }

  if (
    currentShipmentStatus !== "IN_TRANSIT" &&
    IN_TRANSIT_TRACKING_STATUSES.has(normalized)
  ) {
    return "IN_TRANSIT";
  }

  return null;
}
