import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export const AllegroFulfillmentStatusSchema = Type.Union([
  Type.Literal("PROCESSING"),
  Type.Literal("READY_FOR_SHIPMENT"),
  Type.Literal("SENT"),
  Type.Literal("CANCELLED"),
]);
export type AllegroFulfillmentStatus = Static<
  typeof AllegroFulfillmentStatusSchema
>;

export const AllegroFulfillmentUpdateSchema = Type.Object({
  status: AllegroFulfillmentStatusSchema,
});
export type AllegroFulfillmentUpdate = Static<
  typeof AllegroFulfillmentUpdateSchema
>;

export const allegroFulfillmentUpdateValidator: SchemaValidator<
  typeof AllegroFulfillmentUpdateSchema
> = createSchemaValidator(AllegroFulfillmentUpdateSchema);
