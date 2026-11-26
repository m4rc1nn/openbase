import { Type, type Static } from "@sinclair/typebox";
import { LabelFormatSchema, TrackingStatusSchema } from "./couriers";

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

export const DispatchIdParamSchema = Type.Object(
  {
    dispatchId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type DispatchIdParam = Static<typeof DispatchIdParamSchema>;

export const ShipmentDispatchStatusEnum = Type.Union([
  Type.Literal("PENDING"),
  Type.Literal("PROCESSING"),
  Type.Literal("PROCESSED"),
  Type.Literal("FAILED"),
]);

export const CreatedShipmentSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    externalShipmentId: Type.String(),
    carrier: Type.String(),
    trackingNumber: Type.String(),
    trackingUrl: Type.Union([Type.String(), Type.Null()]),
    status: Type.String(),
    labelFormat: Type.Union([LabelFormatSchema, Type.Null()]),
    labelSizeBytes: Type.Union([Type.Integer(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type CreatedShipmentSummary = Static<
  typeof CreatedShipmentSummarySchema
>;

export const ShipmentDispatchStatusResponseSchema = Type.Object(
  {
    dispatchId: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    status: ShipmentDispatchStatusEnum,
    retryCount: Type.Integer(),
    lastError: Type.Union([Type.String(), Type.Null()]),
    processedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    createdAt: Type.String({ format: "date-time" }),
    shipment: Type.Union([CreatedShipmentSummarySchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type ShipmentDispatchStatusResponse = Static<
  typeof ShipmentDispatchStatusResponseSchema
>;
