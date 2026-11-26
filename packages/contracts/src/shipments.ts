import { Type, type Static } from "@sinclair/typebox";
import { TrackingStatusSchema } from "./couriers";

export const DispatchShipmentPackageSchema = Type.Object(
  {
    weight: Type.Number({ minimum: 0.05, maximum: 1000 }),
    width: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
    height: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
    length: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
  },
  { additionalProperties: false },
);
export type DispatchShipmentPackage = Static<
  typeof DispatchShipmentPackageSchema
>;

export const DispatchShipmentRequestSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    courierIntegrationId: Type.String({ format: "uuid" }),
    package: DispatchShipmentPackageSchema,
  },
  { additionalProperties: false },
);
export type DispatchShipmentRequest = Static<
  typeof DispatchShipmentRequestSchema
>;

export const DispatchShipmentHeadersSchema = Type.Object(
  {
    "idempotency-key": Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: true },
);
export type DispatchShipmentHeaders = Static<
  typeof DispatchShipmentHeadersSchema
>;

export const DispatchShipmentResponseSchema = Type.Object(
  {
    dispatchId: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    courierIntegrationId: Type.String({ format: "uuid" }),
    idempotencyKey: Type.String(),
    status: Type.Literal("PENDING"),
  },
  { additionalProperties: false },
);
export type DispatchShipmentResponse = Static<
  typeof DispatchShipmentResponseSchema
>;

export const OrderIdParamSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type OrderIdParam = Static<typeof OrderIdParamSchema>;

export const ShipmentTrackingResponseSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    shipmentId: Type.String(),
    carrier: Type.String(),
    tracking: TrackingStatusSchema,
  },
  { additionalProperties: false },
);
export type ShipmentTrackingResponse = Static<
  typeof ShipmentTrackingResponseSchema
>;
