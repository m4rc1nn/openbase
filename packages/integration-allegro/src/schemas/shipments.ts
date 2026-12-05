import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";
import { OptionalNullable } from "./common";

const WZA_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAllegroWzaShipmentUuid(value: string): boolean {
  return WZA_UUID_REGEX.test(value.trim());
}

export const AllegroDeliveryServiceSchema = Type.Object({
  id: Type.Object({
    deliveryMethodId: Type.String({ minLength: 1 }),
    credentialsId: OptionalNullable(Type.String()),
  }),
  name: Type.String(),
  carrierId: Type.String(),
  owner: OptionalNullable(Type.String()),
  cashOnDelivery: OptionalNullable(
    Type.Object({
      forceRequireIban: OptionalNullable(Type.Boolean()),
    }),
  ),
});
export type AllegroDeliveryService = Static<
  typeof AllegroDeliveryServiceSchema
>;

export const AllegroDeliveryServicesResponseSchema = Type.Object({
  services: Type.Array(AllegroDeliveryServiceSchema),
});
export type AllegroDeliveryServicesResponse = Static<
  typeof AllegroDeliveryServicesResponseSchema
>;

export const allegroDeliveryServicesValidator: SchemaValidator<
  typeof AllegroDeliveryServicesResponseSchema
> = createSchemaValidator(AllegroDeliveryServicesResponseSchema);

export const AllegroCreateShipmentCommandResponseSchema = Type.Object({
  commandId: Type.String(),
  status: OptionalNullable(
    Type.Union([
      Type.Literal("IN_PROGRESS"),
      Type.Literal("SUCCESS"),
      Type.Literal("ERROR"),
    ]),
  ),
  shipmentId: OptionalNullable(Type.String()),
  errors: OptionalNullable(
    Type.Array(
      Type.Object({
        code: OptionalNullable(Type.String()),
        message: OptionalNullable(Type.String()),
        details: OptionalNullable(Type.String()),
        path: OptionalNullable(Type.String()),
      }),
    ),
  ),
});
export type AllegroCreateShipmentCommandResponse = Static<
  typeof AllegroCreateShipmentCommandResponseSchema
>;

export const allegroCreateShipmentCommandValidator: SchemaValidator<
  typeof AllegroCreateShipmentCommandResponseSchema
> = createSchemaValidator(AllegroCreateShipmentCommandResponseSchema);

export const AllegroShipmentDetailsSchema = Type.Object({
  id: Type.String(),
  deliveryMethodId: OptionalNullable(Type.String()),
  credentialsId: OptionalNullable(Type.String()),
  carrier: OptionalNullable(Type.String()),
  packages: OptionalNullable(
    Type.Array(
      Type.Object({
        waybill: OptionalNullable(Type.String()),
        type: OptionalNullable(Type.String()),
      }),
    ),
  ),
});
export type AllegroShipmentDetails = Static<
  typeof AllegroShipmentDetailsSchema
>;

export const allegroShipmentDetailsValidator: SchemaValidator<
  typeof AllegroShipmentDetailsSchema
> = createSchemaValidator(AllegroShipmentDetailsSchema);
