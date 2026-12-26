import { Type, type Static } from "@sinclair/typebox";
import { AddressSchema } from "./orders";

export const ParcelDimensionsSchema = Type.Object(
  {
    lengthCm: Type.Number({ minimum: 1 }),
    widthCm: Type.Number({ minimum: 1 }),
    heightCm: Type.Number({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type ParcelDimensions = Static<typeof ParcelDimensionsSchema>;

export const ShipmentPackageSchema = Type.Object(
  {
    weightKg: Type.Number({ minimum: 0.1 }),
    dimensions: Type.Optional(ParcelDimensionsSchema),
  },
  { additionalProperties: false },
);
export type ShipmentPackage = Static<typeof ShipmentPackageSchema>;

export const ShipmentReceiverSchema = Type.Object(
  {
    ...AddressSchema.properties,
    pickupPointId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const CreateShipmentPayloadSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    idempotencyKey: Type.Optional(Type.String()),
    reference: Type.Optional(Type.String()),
    sender: AddressSchema,
    receiver: ShipmentReceiverSchema,
    packages: Type.Array(ShipmentPackageSchema, { minItems: 1 }),
    insuranceAmount: Type.Optional(Type.Number({ minimum: 0 })),
    codAmount: Type.Optional(Type.Number({ minimum: 0 })),
    codCurrency: Type.Optional(Type.String({ minLength: 3, maxLength: 3 })),
  },
  { additionalProperties: false },
);
export type CreateShipmentPayload = Static<typeof CreateShipmentPayloadSchema>;

export const LABEL_FORMATS = ["PDF", "ZPL", "EPL"] as const;
export enum LabelFormat {
  PDF = "PDF",
  ZPL = "ZPL",
  EPL = "EPL",
}
export const LabelFormatSchema = Type.Enum(LabelFormat);

export const ShipmentResultSchema = Type.Object(
  {
    shipmentId: Type.String(),
    trackingNumber: Type.String(),
    trackingUrl: Type.Optional(Type.String({ format: "uri" })),
    labelFormat: LabelFormatSchema,
  },
  { additionalProperties: false },
);
export type ShipmentResult = Static<typeof ShipmentResultSchema>;

export const PickupPointSchema = Type.Object(
  {
    id: Type.String(),
    name: Type.String(),
    address: AddressSchema,
    latitude: Type.Number(),
    longitude: Type.Number(),
    type: Type.String(),
    description: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type PickupPoint = Static<typeof PickupPointSchema>;

export const TrackingStatusSchema = Type.Object(
  {
    trackingNumber: Type.String(),
    status: Type.String(),
    statusDescription: Type.Optional(Type.String()),
    timestamp: Type.String({ format: "date-time" }),
    location: Type.Optional(Type.String()),
    isDelivered: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type TrackingStatus = Static<typeof TrackingStatusSchema>;
