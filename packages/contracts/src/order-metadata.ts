export interface OrderOperationalSignals {
  readonly buyerLogin: string | null;
  readonly deliveryMethod: string | null;
  readonly pickupPointName: string | null;
  readonly buyerMessage: string | null;
  readonly hasBuyerMessage: boolean;
  readonly hasInvoiceRequest: boolean;
  readonly dispatchDeadline: string | null;
  readonly deliveryCostAmount: string | null;
  readonly deliveryCostCurrency: string | null;
}

function isMetadataRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedMetadataString(
  metadata: unknown,
  keys: readonly string[],
): string | null {
  if (!isMetadataRecord(metadata)) {
    return null;
  }
  for (const key of keys) {
    const raw = metadata[key];
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return null;
}

function readValidIsoTimestamp(
  metadata: Readonly<Record<string, unknown>> | undefined,
  keys: readonly string[],
): string | null {
  const raw = readTrimmedMetadataString(metadata, keys);
  if (!raw) {
    return null;
  }
  const parsedMs = Date.parse(raw);
  if (Number.isNaN(parsedMs)) {
    return null;
  }
  return new Date(parsedMs).toISOString();
}

export function extractOrderOperationalSignals(input: {
  readonly invoiceAddress?: unknown;
  readonly metadata?: Readonly<Record<string, unknown>>;
}): OrderOperationalSignals {
  const metadata = input.metadata;
  const buyerLogin = readTrimmedMetadataString(metadata, [
    "allegroBuyerLogin",
    "buyerLogin",
  ]);
  const deliveryMethod = readTrimmedMetadataString(metadata, [
    "allegroDeliveryMethod",
    "deliveryMethod",
  ]);
  const pickupPointName = readTrimmedMetadataString(metadata, [
    "allegroPickupPointName",
    "pickupPointName",
  ]);
  const buyerMessage = readTrimmedMetadataString(metadata, [
    "allegroMessageToSeller",
    "messageToSeller",
    "buyerMessage",
  ]);
  const dispatchDeadline = readValidIsoTimestamp(metadata, [
    "allegroDispatchDeadline",
    "dispatchDeadline",
  ]);
  const deliveryCostAmount = readTrimmedMetadataString(metadata, [
    "deliveryCostAmount",
    "allegroDeliveryCostAmount",
  ]);
  const deliveryCostCurrency = readTrimmedMetadataString(metadata, [
    "deliveryCostCurrency",
    "allegroDeliveryCostCurrency",
  ]);
  const hasInvoiceRequest =
    Boolean(input.invoiceAddress) ||
    metadata?.["allegroInvoiceRequired"] === true ||
    metadata?.["invoiceRequired"] === true;

  return {
    buyerLogin,
    deliveryMethod,
    pickupPointName,
    buyerMessage,
    hasBuyerMessage: buyerMessage !== null,
    hasInvoiceRequest,
    dispatchDeadline,
    deliveryCostAmount,
    deliveryCostCurrency,
  };
}

export function extractOrderItemOfferId(metadata: unknown): string | null {
  return readTrimmedMetadataString(metadata, [
    "externalOfferId",
    "allegroOfferId",
  ]);
}

export function extractOrderItemImageUrl(metadata: unknown): string | null {
  return readTrimmedMetadataString(metadata, ["imageUrl"]);
}

export function extractMarketplaceFulfillmentStatus(
  metadata: unknown,
): string | null {
  return readTrimmedMetadataString(metadata, [
    "fulfillmentStatus",
    "allegroFulfillmentStatus",
  ]);
}
