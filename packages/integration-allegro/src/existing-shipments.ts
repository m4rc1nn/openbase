import { isAllegroWzaShipmentUuid } from "./schemas/index";
import type { AllegroCheckoutFormShipment } from "./schemas/index";

export interface NormalizedExistingAllegroShipment {
  readonly waybill: string;
  readonly externalShipmentId: string;
  readonly carrier: string;
  readonly wzaShipmentUuid: string | null;
}

/**
 * Normalizes a shipment record returned by Allegro checkout-form shipments API
 * into canonical fields shared by API backfill and Temporal reconciliation.
 * Returns `null` when the waybill number is empty.
 */
export function normalizeExistingAllegroShipment(
  raw: AllegroCheckoutFormShipment,
): NormalizedExistingAllegroShipment | null {
  const waybill = raw.waybill.trim();
  if (!waybill) {
    return null;
  }
  const carrier = raw.carrierId.trim() || "ALLEGRO";
  const rawId = raw.id?.trim() || "";
  const externalShipmentId = rawId || waybill;
  const wzaShipmentUuid = isAllegroWzaShipmentUuid(rawId) ? rawId : null;
  return {
    waybill,
    externalShipmentId,
    carrier,
    wzaShipmentUuid,
  };
}
