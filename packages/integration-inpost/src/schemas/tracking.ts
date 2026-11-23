import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export const InPostTrackingDetailSchema = Type.Object({
  status: Type.String(),
  origin_status: Type.String(),
  agency: Type.Optional(Type.String()),
  datetime: Type.String(),
  description: Type.Optional(Type.String()),
});
export type InPostTrackingDetail = Static<typeof InPostTrackingDetailSchema>;

export const InPostTrackingResponseSchema = Type.Object({
  tracking_number: Type.String(),
  service: Type.String(),
  status: Type.String(),
  tracking_details: Type.Array(InPostTrackingDetailSchema),
});
export type InPostTrackingResponse = Static<
  typeof InPostTrackingResponseSchema
>;

export const inPostTrackingValidator: SchemaValidator<
  typeof InPostTrackingResponseSchema
> = createSchemaValidator(InPostTrackingResponseSchema);
