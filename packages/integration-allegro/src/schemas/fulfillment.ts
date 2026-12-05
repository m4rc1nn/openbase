import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export const AllegroOutboundFulfillmentStatusSchema = Type.Union([
  Type.Literal("PROCESSING"),
  Type.Literal("READY_FOR_SHIPMENT"),
  Type.Literal("SENT"),
  Type.Literal("PICKED_UP"),
  Type.Literal("CANCELLED"),
]);
export type AllegroOutboundFulfillmentStatus = Static<
  typeof AllegroOutboundFulfillmentStatusSchema
>;

export const AllegroFulfillmentStatusSchema = Type.Union([
  Type.Literal("NEW"),
  Type.Literal("PROCESSING"),
  Type.Literal("READY_FOR_SHIPMENT"),
  Type.Literal("READY_FOR_PICKUP"),
  Type.Literal("SENT"),
  Type.Literal("PICKED_UP"),
  Type.Literal("CANCELLED"),
  Type.Literal("SUSPENDED"),
  Type.Literal("RETURNED"),
]);
export type AllegroFulfillmentStatus = Static<
  typeof AllegroFulfillmentStatusSchema
>;

export const AllegroFulfillmentUpdateSchema = Type.Object({
  status: AllegroOutboundFulfillmentStatusSchema,
});
export type AllegroFulfillmentUpdate = Static<
  typeof AllegroFulfillmentUpdateSchema
>;

export const allegroFulfillmentUpdateValidator: SchemaValidator<
  typeof AllegroFulfillmentUpdateSchema
> = createSchemaValidator(AllegroFulfillmentUpdateSchema);

export const AllegroCarrierSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
});
export type AllegroCarrier = Static<typeof AllegroCarrierSchema>;

export const AllegroCarriersResponseSchema = Type.Object({
  carriers: Type.Array(AllegroCarrierSchema),
});
export type AllegroCarriersResponse = Static<
  typeof AllegroCarriersResponseSchema
>;

export const allegroCarriersValidator: SchemaValidator<
  typeof AllegroCarriersResponseSchema
> = createSchemaValidator(AllegroCarriersResponseSchema);

export const AllegroCheckoutFormShipmentSchema = Type.Object({
  id: Type.Optional(Type.String()),
  carrierId: Type.String(),
  waybill: Type.String(),
  carrierName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  createdAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
export type AllegroCheckoutFormShipment = Static<
  typeof AllegroCheckoutFormShipmentSchema
>;

export const AllegroCheckoutFormShipmentsResponseSchema = Type.Object({
  shipments: Type.Array(AllegroCheckoutFormShipmentSchema),
});
export type AllegroCheckoutFormShipmentsResponse = Static<
  typeof AllegroCheckoutFormShipmentsResponseSchema
>;

export const allegroCheckoutFormShipmentsValidator: SchemaValidator<
  typeof AllegroCheckoutFormShipmentsResponseSchema
> = createSchemaValidator(AllegroCheckoutFormShipmentsResponseSchema);

export const AllegroAddShipmentRequestSchema = Type.Object({
  carrierId: Type.String({ minLength: 1 }),
  waybill: Type.String({ minLength: 1 }),
  carrierName: Type.Optional(Type.String({ minLength: 1 })),
});
export type AllegroAddShipmentRequest = Static<
  typeof AllegroAddShipmentRequestSchema
>;

export const allegroAddShipmentValidator: SchemaValidator<
  typeof AllegroAddShipmentRequestSchema
> = createSchemaValidator(AllegroAddShipmentRequestSchema);
