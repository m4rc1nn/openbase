import { Type, Static } from "@sinclair/typebox";
import { AddressSchema } from "./orders.js";

export const ParcelDimensionsSchema = Type.Object({
  lengthCm: Type.Number({ minimum: 1 }),
  widthCm: Type.Number({ minimum: 1 }),
  heightCm: Type.Number({ minimum: 1 }),
});
export type ParcelDimensions = Static<typeof ParcelDimensionsSchema>;

export const ShipmentPackageSchema = Type.Object({
  weightKg: Type.Number({ minimum: 0.1 }),
  dimensions: Type.Optional(ParcelDimensionsSchema),
});
export type ShipmentPackage = Static<typeof ShipmentPackageSchema>;

export const CreateShipmentPayloadSchema = Type.Object({
  orderId: Type.String({ format: "uuid" }),
  idempotencyKey: Type.Optional(Type.String()),
  reference: Type.Optional(Type.String()),
  sender: AddressSchema,
  receiver: Type.Intersect([
    AddressSchema,
    Type.Object({ pickupPointId: Type.Optional(Type.String()) }),
  ]),
  packages: Type.Array(ShipmentPackageSchema, { minItems: 1 }),
  insuranceAmount: Type.Optional(Type.Number({ minimum: 0 })),
  codAmount: Type.Optional(Type.Number({ minimum: 0 })),
});
export type CreateShipmentPayload = Static<typeof CreateShipmentPayloadSchema>;

export enum LabelFormat {
  PDF = "PDF",
  ZPL = "ZPL",
  EPL = "EPL",
}
export const LabelFormatSchema = Type.Enum(LabelFormat);

export const ShipmentResultSchema = Type.Object({
  shipmentId: Type.String(),
  trackingNumber: Type.String(),
  trackingUrl: Type.Optional(Type.String({ format: "uri" })),
  labelFormat: LabelFormatSchema,
  labelBufferBase64: Type.String(),
});
export type ShipmentResult = Static<typeof ShipmentResultSchema>;

export const PickupPointSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  address: AddressSchema,
  latitude: Type.Number(),
  longitude: Type.Number(),
  type: Type.String(),
  description: Type.Optional(Type.String()),
});
export type PickupPoint = Static<typeof PickupPointSchema>;

export const TrackingStatusSchema = Type.Object({
  trackingNumber: Type.String(),
  status: Type.String(),
  statusDescription: Type.Optional(Type.String()),
  timestamp: Type.String({ format: "date-time" }),
  location: Type.Optional(Type.String()),
  isDelivered: Type.Boolean(),
});
export type TrackingStatus = Static<typeof TrackingStatusSchema>;
