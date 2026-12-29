import { Type, type Static, type TSchema } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";

const OptionalNullable = <T extends TSchema>(schema: T) =>
  Type.Optional(Type.Union([schema, Type.Null()]));

export const ERLI_EXTERNAL_VENDORS = [
  "inpost",
  "pocztaPolska",
  "dhl",
  "dpd",
  "ups",
  "gls",
  "orlen",
  "pocztex24",
  "ownTransport",
  "selfPickup",
  "ambroExpress",
  "pekaes",
  "tntExpress",
  "schenker",
  "dsv",
  "dts",
  "geis",
  "fedex",
  "jasFBG",
  "patronService",
  "raben",
  "rhenus",
  "rohligSuus",
  "hellmann",
  "derKurier",
] as const;

export type ErliExternalShipmentVendor = (typeof ERLI_EXTERNAL_VENDORS)[number];

export type ErliExternalParcelStatus =
  | "preparing"
  | "readyToSend"
  | "waitingForCourier"
  | "sent"
  | "readyToPickup"
  | "pickupTimeExpired"
  | "delivered"
  | "returned"
  | "canceled"
  | "deliveryUnsuccessful"
  | "redirected";

export const ErliExternalParcelErrorSchema = Type.Object({
  errorCode: Type.Number(),
  errorMessage: Type.String(),
});

export const ErliCreateExternalParcelItemResultSchema = Type.Object({
  id: OptionalNullable(Type.Number()),
  orderId: OptionalNullable(Type.String()),
  vendor: OptionalNullable(Type.String()),
  trackingNumber: OptionalNullable(Type.String()),
  status: OptionalNullable(Type.String()),
  error: OptionalNullable(Type.Array(ErliExternalParcelErrorSchema)),
});
export type ErliCreateExternalParcelItemResult = Static<
  typeof ErliCreateExternalParcelItemResultSchema
>;

export const ErliCreateExternalParcelResponseSchema = Type.Array(
  ErliCreateExternalParcelItemResultSchema,
);

export const erliCreateExternalParcelResponseValidator = createSchemaValidator(
  ErliCreateExternalParcelResponseSchema,
);
