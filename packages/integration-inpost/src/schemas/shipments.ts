import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export const InPostParcelSchema = Type.Object({
  template: Type.Optional(
    Type.Union([
      Type.Literal("small"),
      Type.Literal("medium"),
      Type.Literal("large"),
    ]),
  ),
  dimensions: Type.Optional(
    Type.Object({
      length: Type.Number(),
      width: Type.Number(),
      height: Type.Number(),
      unit: Type.Literal("mm"),
    }),
  ),
  weight: Type.Optional(
    Type.Object({
      amount: Type.Number(),
      unit: Type.Literal("kg"),
    }),
  ),
});
export type InPostParcel = Static<typeof InPostParcelSchema>;

export const InPostAddressSchema = Type.Object({
  street: Type.String(),
  building_number: Type.String(),
  apartment_number: Type.Optional(Type.String()),
  city: Type.String(),
  post_code: Type.String(),
  country_code: Type.String(),
});

export const InPostShipmentRequestSchema = Type.Object({
  receiver: Type.Object({
    name: Type.Optional(Type.String()),
    company_name: Type.Optional(Type.String()),
    first_name: Type.Optional(Type.String()),
    last_name: Type.Optional(Type.String()),
    email: Type.String(),
    phone: Type.String(),
    address: Type.Optional(InPostAddressSchema),
  }),
  sender: Type.Optional(
    Type.Object({
      name: Type.Optional(Type.String()),
      company_name: Type.Optional(Type.String()),
      first_name: Type.Optional(Type.String()),
      last_name: Type.Optional(Type.String()),
      email: Type.Optional(Type.String()),
      phone: Type.Optional(Type.String()),
      address: Type.Optional(InPostAddressSchema),
    }),
  ),
  parcels: Type.Array(InPostParcelSchema),
  custom_attributes: Type.Optional(
    Type.Object({
      target_point: Type.Optional(Type.String()),
      dropoff_point: Type.Optional(Type.String()),
    }),
  ),
  service: Type.Union([
    Type.Literal("inpost_locker_standard"),
    Type.Literal("inpost_courier_standard"),
  ]),
  reference: Type.Optional(Type.String()),
  insurance: Type.Optional(
    Type.Object({
      amount: Type.Number(),
      currency: Type.Literal("PLN"),
    }),
  ),
  cod: Type.Optional(
    Type.Object({
      amount: Type.Number(),
      currency: Type.Literal("PLN"),
    }),
  ),
});
export type InPostShipmentRequest = Static<typeof InPostShipmentRequestSchema>;

export const InPostShipmentResponseSchema = Type.Object({
  id: Type.Number(),
  status: Type.String(),
  tracking_number: Type.String(),
  service: Type.String(),
  created_at: Type.String(),
  updated_at: Type.String(),
});
export type InPostShipmentResponse = Static<
  typeof InPostShipmentResponseSchema
>;

export const inPostShipmentRequestValidator: SchemaValidator<
  typeof InPostShipmentRequestSchema
> = createSchemaValidator(InPostShipmentRequestSchema);

export const inPostShipmentResponseValidator: SchemaValidator<
  typeof InPostShipmentResponseSchema
> = createSchemaValidator(InPostShipmentResponseSchema);
