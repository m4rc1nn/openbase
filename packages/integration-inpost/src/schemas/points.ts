import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";
import { InPostGeoLocationSchema, InPostPointAddressSchema } from "./common.js";

export const InPostPointSchema = Type.Object({
  name: Type.String(),
  type: Type.Array(Type.String()),
  location: InPostGeoLocationSchema,
  address_details: InPostPointAddressSchema,
  description: Type.Optional(Type.String()),
  status: Type.Union([Type.Literal("Operating"), Type.Literal("NonOperating")]),
});
export type InPostPoint = Static<typeof InPostPointSchema>;

export const InPostPointsResponseSchema = Type.Object({
  items: Type.Array(InPostPointSchema),
  count: Type.Number(),
  page: Type.Number(),
  total_pages: Type.Number(),
});
export type InPostPointsResponse = Static<typeof InPostPointsResponseSchema>;

export const inPostPointsValidator: SchemaValidator<
  typeof InPostPointsResponseSchema
> = createSchemaValidator(InPostPointsResponseSchema);
