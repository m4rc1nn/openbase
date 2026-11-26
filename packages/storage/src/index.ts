export * from "./types";
export * from "./s3-storage";
export * from "./memory-storage";

const ALLOWED_EXTENSIONS = new Set(["pdf", "zpl", "epl", "bin"]);

export function sanitizeExtension(format: string): string {
  const normalized = format.trim().toLowerCase();
  return ALLOWED_EXTENSIONS.has(normalized) ? normalized : "bin";
}

export function buildShipmentLabelObjectKey(options: {
  accountId: string;
  orderId: string;
  shipmentId: string;
  labelFormat: string;
}): string {
  const safeAccountId = options.accountId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeOrderId = options.orderId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeShipmentId = options.shipmentId.replace(/[^a-zA-Z0-9_-]/g, "");
  const ext = sanitizeExtension(options.labelFormat);

  if (!safeAccountId || !safeOrderId || !safeShipmentId) {
    throw new Error("Invalid identifier for shipment label object key.");
  }

  return `tenants/${safeAccountId}/shipments/${safeOrderId}/${safeShipmentId}.${ext}`;
}
