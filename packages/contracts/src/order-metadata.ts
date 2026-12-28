import { Type, type Static } from "@sinclair/typebox";
import { OrderItemBundleSnapshotSchema } from "./bundles";

export const OrderCodSettlementSchema = Type.Object(
  {
    currency: Type.String({ minLength: 3, maxLength: 3 }),
    totalDue: Type.Union([Type.String(), Type.Number()]),
    paidAmount: Type.Optional(Type.Union([Type.String(), Type.Number()])),
    codBookedAmount: Type.Optional(Type.Union([Type.String(), Type.Number()])),
    shippingCost: Type.Optional(Type.Union([Type.String(), Type.Number()])),
    discountAmount: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  },
  { additionalProperties: false },
);
export type OrderCodSettlement = Static<typeof OrderCodSettlementSchema>;

export const OrderMarketplaceConflictSchema = Type.Object(
  {
    type: Type.String(),
    existingStatus: Type.String(),
    incomingStatus: Type.String(),
    detectedAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);
export type OrderMarketplaceConflict = Static<
  typeof OrderMarketplaceConflictSchema
>;

export const OrderCompensationFailureSchema = Type.Object(
  {
    shipmentId: Type.String(),
    error: Type.String(),
    occurredAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);
export type OrderCompensationFailure = Static<
  typeof OrderCompensationFailureSchema
>;

/**
 * Canonical, provider-agnostic operational metadata stored on `orders.metadata`.
 * Marketplace connectors MUST normalize provider-specific keys on ingest.
 */
export interface OrderMetadata {
  readonly buyerLogin?: string;
  readonly deliveryMethod?: string;
  readonly deliveryMethodId?: string;
  readonly pickupPointName?: string;
  readonly buyerMessage?: string;
  readonly dispatchDeadline?: string;
  readonly invoiceRequired?: boolean;
  readonly paymentType?: string;
  readonly deliveryCostAmount?: string;
  readonly deliveryCostCurrency?: string;
  readonly codSettlement?: OrderCodSettlement;
  readonly fulfillmentStatus?: string;
  readonly marketplaceConflict?: OrderMarketplaceConflict;
  readonly compensationFailure?: OrderCompensationFailure;
  readonly inventoryWarnings?: readonly Record<string, unknown>[];
  readonly externalAttributes?: Readonly<Record<string, unknown>>;
}

export const OrderItemMetadataSchema = Type.Object(
  {
    externalOfferId: Type.Optional(Type.String()),
    externalLineItemId: Type.Optional(Type.String()),
    imageUrl: Type.Optional(Type.String()),
    bundleSnapshot: Type.Optional(OrderItemBundleSnapshotSchema),
  },
  { additionalProperties: false },
);
export type OrderItemMetadata = Static<typeof OrderItemMetadataSchema>;

export const OrderMetadataSchema = Type.Object(
  {
    buyerLogin: Type.Optional(Type.String()),
    deliveryMethod: Type.Optional(Type.String()),
    deliveryMethodId: Type.Optional(Type.String()),
    pickupPointName: Type.Optional(Type.String()),
    buyerMessage: Type.Optional(Type.String()),
    dispatchDeadline: Type.Optional(Type.String()),
    invoiceRequired: Type.Optional(Type.Boolean()),
    paymentType: Type.Optional(Type.String()),
    deliveryCostAmount: Type.Optional(Type.String()),
    deliveryCostCurrency: Type.Optional(Type.String()),
    codSettlement: Type.Optional(OrderCodSettlementSchema),
    fulfillmentStatus: Type.Optional(Type.String()),
    marketplaceConflict: Type.Optional(OrderMarketplaceConflictSchema),
    compensationFailure: Type.Optional(OrderCompensationFailureSchema),
    inventoryWarnings: Type.Optional(
      Type.Array(Type.Record(Type.String(), Type.Unknown())),
    ),
    externalAttributes: Type.Optional(
      Type.Record(Type.String(), Type.Unknown()),
    ),
  },
  { additionalProperties: false },
);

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

function trimToNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeIsoTimestamp(
  value: string | null | undefined,
): string | null {
  const trimmed = trimToNull(value);
  if (!trimmed) {
    return null;
  }
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    return null;
  }
  return new Date(parsedMs).toISOString();
}

export function extractOrderOperationalSignals(input: {
  readonly buyerLogin?: string | null;
  readonly deliveryMethod?: string | null;
  readonly dispatchDeadline?: string | null;
  readonly invoiceAddress?: unknown;
  readonly metadata?: OrderMetadata | null;
}): OrderOperationalSignals {
  const meta = input.metadata;
  const buyerLogin = trimToNull(input.buyerLogin ?? meta?.buyerLogin);
  const deliveryMethod = trimToNull(
    input.deliveryMethod ?? meta?.deliveryMethod,
  );
  const pickupPointName = trimToNull(meta?.pickupPointName);
  const buyerMessage = trimToNull(meta?.buyerMessage);
  const dispatchDeadline = normalizeIsoTimestamp(
    input.dispatchDeadline ?? meta?.dispatchDeadline,
  );
  const deliveryCostAmount = trimToNull(meta?.deliveryCostAmount);
  const deliveryCostCurrency = trimToNull(meta?.deliveryCostCurrency);
  const hasInvoiceRequest =
    Boolean(input.invoiceAddress) || meta?.invoiceRequired === true;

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

export function extractOrderItemOfferId(
  metadata: OrderItemMetadata | null | undefined,
): string | null {
  return trimToNull(metadata?.externalOfferId);
}

export function extractOrderItemImageUrl(
  metadata: OrderItemMetadata | null | undefined,
): string | null {
  return trimToNull(metadata?.imageUrl);
}

export function extractMarketplaceFulfillmentStatus(
  metadata: OrderMetadata | null | undefined,
): string | null {
  return trimToNull(metadata?.fulfillmentStatus);
}

export function parseOrderMarketplaceConflict(
  metadata: OrderMetadata | null | undefined,
): OrderMarketplaceConflict | null {
  return metadata?.marketplaceConflict ?? null;
}

export function parseOrderCompensationFailure(
  metadata: OrderMetadata | null | undefined,
): OrderCompensationFailure | null {
  return metadata?.compensationFailure ?? null;
}
