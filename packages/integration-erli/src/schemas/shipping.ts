import { Type, type Static, type TSchema } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";

const Nullable = <T extends TSchema>(schema: T) =>
  Type.Union([schema, Type.Null()]);
const OptionalNullable = <T extends TSchema>(schema: T) =>
  Type.Optional(Nullable(schema));

export const ERLI_PARCEL_STATUS_VALUES = [
  "preparing",
  "readyToSend",
  "waitingForCourier",
  "sent",
  "onTheWay",
  "readyToDeliver",
  "delivered",
  "readyToPickup",
  "pickupTimeExpired",
  "returned",
  "canceled",
  "claimed",
  "trackingUnavailable",
  "unknown",
  "error",
  "deliveryUnsuccessful",
  "redirected",
  "technical",
  "trackingExpired",
] as const;

export type ErliParcelStatus = (typeof ERLI_PARCEL_STATUS_VALUES)[number];

export function parseErliParcelStatus(raw: string): ErliParcelStatus {
  switch (raw.trim()) {
    case "preparing":
      return "preparing";
    case "readyToSend":
      return "readyToSend";
    case "waitingForCourier":
      return "waitingForCourier";
    case "sent":
      return "sent";
    case "onTheWay":
      return "onTheWay";
    case "readyToDeliver":
      return "readyToDeliver";
    case "delivered":
      return "delivered";
    case "readyToPickup":
      return "readyToPickup";
    case "pickupTimeExpired":
      return "pickupTimeExpired";
    case "returned":
      return "returned";
    case "canceled":
      return "canceled";
    case "claimed":
      return "claimed";
    case "trackingUnavailable":
      return "trackingUnavailable";
    case "error":
      return "error";
    case "deliveryUnsuccessful":
      return "deliveryUnsuccessful";
    case "redirected":
      return "redirected";
    case "technical":
      return "technical";
    case "trackingExpired":
      return "trackingExpired";
    default:
      return "unknown";
  }
}

export interface NormalizedErliParcelState {
  readonly isDelivered: boolean;
  readonly isReturned: boolean;
  readonly isCancelled: boolean;
  readonly isInTransit: boolean;
}

export function mapErliParcelStatusToState(
  rawStatus: string,
): NormalizedErliParcelState {
  const status = parseErliParcelStatus(rawStatus);
  switch (status) {
    case "delivered":
      return {
        isDelivered: true,
        isReturned: false,
        isCancelled: false,
        isInTransit: false,
      };
    case "returned":
      return {
        isDelivered: false,
        isReturned: true,
        isCancelled: false,
        isInTransit: false,
      };
    case "canceled":
      return {
        isDelivered: false,
        isReturned: false,
        isCancelled: true,
        isInTransit: false,
      };
    case "sent":
    case "onTheWay":
    case "readyToDeliver":
    case "readyToPickup":
    case "pickupTimeExpired":
    case "deliveryUnsuccessful":
    case "redirected":
    case "claimed":
      return {
        isDelivered: false,
        isReturned: false,
        isCancelled: false,
        isInTransit: true,
      };
    case "preparing":
    case "readyToSend":
    case "waitingForCourier":
    case "trackingUnavailable":
    case "unknown":
    case "error":
    case "technical":
    case "trackingExpired":
      return {
        isDelivered: false,
        isReturned: false,
        isCancelled: false,
        isInTransit: false,
      };
  }
}

const ERLI_BROKERED_METHOD_RE = /^(?:erli|internal)[A-Z]/;

/**
 * Returns true when an Erli delivery `typeId` belongs to Erli-brokered shipping
 * methods (`/dictionaries/shippingMethods`), such as `erliPaczkomat` or
 * `erliDPDKurier10kg`.
 */
export function isErliBrokeredDeliveryMethod(
  typeId: string | null | undefined,
): boolean {
  if (typeof typeId !== "string") {
    return false;
  }
  const trimmed = typeId.trim();
  return trimmed.length > 0 && ERLI_BROKERED_METHOD_RE.test(trimmed);
}

/**
 * Maps an Erli shipping method `typeId` to a readable carrier name.
 */
export function inferErliCarrierFromMethodId(typeId: string): string {
  const lower = typeId.toLowerCase();
  if (lower.includes("inpost") || lower.includes("paczkomat")) {
    return "INPOST";
  }
  if (lower.includes("dpd")) {
    return "DPD";
  }
  if (lower.includes("dhl")) {
    return "DHL";
  }
  if (lower.includes("orlen")) {
    return "ORLEN";
  }
  if (lower.includes("pocztex") || lower.includes("poczta")) {
    return "POCZTA_POLSKA";
  }
  return "ERLI_SHIPPING";
}

export function isErliParcelId(value: string): boolean {
  return /^[1-9]\d*$/.test(value.trim());
}

/**
 * Produces operator-friendly explanations for documented Erli parcel error codes
 * while preserving the original provider message for diagnostics.
 */
export function formatErliParcelError(
  errorCode: number,
  errorMessage: string,
): string {
  const detail = errorMessage.trim();
  switch (errorCode) {
    case 1102:
      if (detail.toLowerCase().includes("dpd")) {
        return `DPD insurance is not configured in the Erli Seller Panel (${detail}).`;
      }
      return `Erli could not create the parcel (${errorCode}): ${detail}`;
    case 1107:
      return `Erli could not resolve a posting point for this delivery method (${errorCode}): ${detail}`;
    case 1109:
      return `Recipient address must match across all parcels for this order (${errorCode}): ${detail}`;
    case 1110:
      return `Cannot create a parcel for a cancelled Erli order (${errorCode}): ${detail}`;
    case 1206:
      return `Parcel dimensions are required for this Erli delivery method (${errorCode}): ${detail}`;
    case 1211:
      return `Parcel weight or dimensions exceed limits for this Erli delivery method (${errorCode}): ${detail}`;
    case 1212:
      return `Invalid posting point, pickup point, or delivery type for Erli shipping (${errorCode}): ${detail}`;
    case 1213:
      return `Carrier rejected the Erli parcel operation (${errorCode}): ${detail}`;
    default:
      return `Erli shipping error (${errorCode}): ${detail}`;
  }
}

export const ErliParcelDimensionsSchema = Type.Object({
  width: Type.Number({ minimum: 1, maximum: 2000 }),
  height: Type.Number({ minimum: 1, maximum: 2000 }),
  length: Type.Number({ minimum: 1, maximum: 2000 }),
  weight: Type.Integer({ minimum: 10, maximum: 700000 }),
});
export type ErliParcelDimensions = Static<typeof ErliParcelDimensionsSchema>;

export const ErliParcelErrorSchema = Type.Object({
  errorCode: Type.Number(),
  errorMessage: Type.String(),
});
export type ErliParcelError = Static<typeof ErliParcelErrorSchema>;

export const ErliParcelStatusHistoryEntrySchema = Type.Object({
  status: Type.String(),
  changed: OptionalNullable(Type.String()),
});

export const ErliParcelShippingSchema = Type.Object({
  typeId: Type.String(),
  postingPointId: OptionalNullable(Type.Integer()),
  additionalInformation: OptionalNullable(Type.String()),
  registeredAt: OptionalNullable(Type.String()),
  waybillExpiration: OptionalNullable(Type.String()),
  waybills: OptionalNullable(Type.Array(Type.String())),
  pickupProtocol: OptionalNullable(Type.String()),
});
export type ErliParcelShipping = Static<typeof ErliParcelShippingSchema>;

export const ErliParcelSchema = Type.Object({
  id: OptionalNullable(Type.Integer()),
  type: Type.String(),
  orderId: OptionalNullable(Type.String()),
  erliPro: OptionalNullable(Type.Boolean()),
  dimensions: ErliParcelDimensionsSchema,
  errors: OptionalNullable(Type.Array(ErliParcelErrorSchema)),
  status: Type.String(),
  statusHistory: OptionalNullable(
    Type.Array(ErliParcelStatusHistoryEntrySchema),
  ),
  shipping: ErliParcelShippingSchema,
  trackingNumber: OptionalNullable(Type.String()),
  createdAt: Type.String(),
  updatedAt: Type.String(),
});
export type ErliParcel = Static<typeof ErliParcelSchema>;

export const ErliParcelArraySchema = Type.Array(ErliParcelSchema);

export const ErliShippingMethodSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  groupId: Type.String(),
  operator: Type.String(),
  cod: Type.Boolean(),
  maxUnitPrice: OptionalNullable(Type.Integer()),
  minDimensions: OptionalNullable(Type.Unknown()),
  maxDimensions: OptionalNullable(Type.Unknown()),
  maxPointDimensions: OptionalNullable(Type.Unknown()),
});
export type ErliShippingMethod = Static<typeof ErliShippingMethodSchema>;

export const ErliShippingMethodsResponseSchema = Type.Array(
  ErliShippingMethodSchema,
);

export const ErliPostingPointSchema = Type.Object({
  id: Type.Number(),
  name: Type.String(),
  companyName: OptionalNullable(Type.String()),
  phone: OptionalNullable(Type.String()),
  email: OptionalNullable(Type.String()),
  street: OptionalNullable(Type.String()),
  buildingNumber: OptionalNullable(Type.String()),
  flatNumber: OptionalNullable(Type.String()),
  zip: OptionalNullable(Type.String()),
  city: OptionalNullable(Type.String()),
  isDefault: Type.Boolean(),
  type: Type.String(),
  pointCode: OptionalNullable(Type.String()),
});
export type ErliPostingPoint = Static<typeof ErliPostingPointSchema>;

export const ErliPostingPointsResponseSchema = Type.Array(
  ErliPostingPointSchema,
);

export const ErliPickupProtocolsResponseSchema = Type.Object({
  url: Type.String({ minLength: 1 }),
});
export type ErliPickupProtocolsResponse = Static<
  typeof ErliPickupProtocolsResponseSchema
>;

export interface ErliCreateParcelItemInput {
  readonly orderId: string;
  readonly dimensions: ErliParcelDimensions;
  readonly shipping: {
    readonly typeId: string;
    readonly postingPointId?: number;
    readonly additionalInformation?: string;
    readonly nonStandard?: true;
  };
  readonly integrationSource: "shopApi";
}

export type ErliSearchParcelsFilter =
  | {
      readonly field: "id";
      readonly operator: "=" | "!=" | ">" | ">=" | "<" | "<=";
      readonly value: number;
    }
  | {
      readonly field: "id";
      readonly operator: "in" | "nin";
      readonly value: readonly number[];
    }
  | {
      readonly field: "orderId";
      readonly operator: "=" | "!=" | ">" | ">=" | "<" | "<=";
      readonly value: string;
    }
  | {
      readonly field: "orderId";
      readonly operator: "in" | "nin";
      readonly value: readonly string[];
    }
  | {
      readonly field: "updatedAt";
      readonly operator: "=" | "!=" | ">" | ">=" | "<" | "<=";
      readonly value: string;
    };

export const erliParcelValidator = createSchemaValidator(ErliParcelSchema);
export const erliParcelArrayValidator = createSchemaValidator(
  ErliParcelArraySchema,
);
export const erliShippingMethodsResponseValidator = createSchemaValidator(
  ErliShippingMethodsResponseSchema,
);
export const erliPostingPointsResponseValidator = createSchemaValidator(
  ErliPostingPointsResponseSchema,
);
export const erliPickupProtocolsResponseValidator = createSchemaValidator(
  ErliPickupProtocolsResponseSchema,
);
