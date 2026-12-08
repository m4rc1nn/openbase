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

/**
 * @deprecated Use `GET /shipment-management/delivery-proposals/{orderId}` (`AllegroDeliveryProposalsResponseSchema`) instead.
 */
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

export const AllegroPackageTransportingInfoSchema = Type.Object({
  carrierId: OptionalNullable(Type.String()),
  carrierWaybill: OptionalNullable(Type.String()),
});
export type AllegroPackageTransportingInfo = Static<
  typeof AllegroPackageTransportingInfoSchema
>;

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
        transportingInfo: OptionalNullable(
          Type.Array(AllegroPackageTransportingInfoSchema),
        ),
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

export const AllegroMoneyValueSchema = Type.Object({
  amount: OptionalNullable(Type.Union([Type.String(), Type.Number()])),
  currency: OptionalNullable(Type.String()),
});
export type AllegroMoneyValue = Static<typeof AllegroMoneyValueSchema>;

export const AllegroDeliveryProposalAdditionalServiceSchema = Type.Object({
  id: Type.String(),
  name: OptionalNullable(Type.String()),
  description: OptionalNullable(Type.String()),
});
export type AllegroDeliveryProposalAdditionalService = Static<
  typeof AllegroDeliveryProposalAdditionalServiceSchema
>;

export const AllegroDeliveryProposalAdditionalPropertySchema = Type.Object({
  id: Type.String(),
  name: OptionalNullable(Type.String()),
  description: OptionalNullable(Type.String()),
  required: OptionalNullable(Type.Boolean()),
  options: OptionalNullable(Type.Array(Type.String())),
});
export type AllegroDeliveryProposalAdditionalProperty = Static<
  typeof AllegroDeliveryProposalAdditionalPropertySchema
>;

export const AllegroDeliveryOptionSchema = Type.Object({
  id: OptionalNullable(
    Type.Object({
      deliveryMethodId: OptionalNullable(Type.String()),
      credentialsId: OptionalNullable(Type.String()),
    }),
  ),
  deliveryMethodId: OptionalNullable(Type.String()),
  credentialsId: OptionalNullable(Type.String()),
  name: OptionalNullable(Type.String()),
  carrierId: OptionalNullable(Type.String()),
  owner: OptionalNullable(Type.String()),
  packageTypes: OptionalNullable(Type.Array(Type.String())),
  additionalServices: OptionalNullable(
    Type.Array(AllegroDeliveryProposalAdditionalServiceSchema),
  ),
  additionalProperties: OptionalNullable(
    Type.Array(AllegroDeliveryProposalAdditionalPropertySchema),
  ),
  cashOnDelivery: OptionalNullable(
    Type.Object({
      limit: OptionalNullable(AllegroMoneyValueSchema),
      paymentType: OptionalNullable(Type.String()),
      forceRequireIban: OptionalNullable(Type.Boolean()),
    }),
  ),
  insurance: OptionalNullable(
    Type.Object({
      limit: OptionalNullable(AllegroMoneyValueSchema),
    }),
  ),
});
export type AllegroDeliveryOption = Static<typeof AllegroDeliveryOptionSchema>;

export const AllegroDeliveryProposalPartySchema = Type.Object({
  name: OptionalNullable(Type.String()),
  company: OptionalNullable(Type.String()),
  street: OptionalNullable(Type.String()),
  postCode: OptionalNullable(Type.String()),
  postalCode: OptionalNullable(Type.String()),
  city: OptionalNullable(Type.String()),
  countryCode: OptionalNullable(Type.String()),
  email: OptionalNullable(Type.String()),
  phone: OptionalNullable(Type.String()),
  point: OptionalNullable(Type.String()),
});
export type AllegroDeliveryProposalParty = Static<
  typeof AllegroDeliveryProposalPartySchema
>;

export const AllegroDeliveryProposalsResponseSchema = Type.Object({
  suggestedInput: OptionalNullable(
    Type.Object({
      deliveryMethodId: OptionalNullable(Type.String()),
      credentialsId: OptionalNullable(Type.String()),
      sender: OptionalNullable(AllegroDeliveryProposalPartySchema),
      receiver: OptionalNullable(AllegroDeliveryProposalPartySchema),
      cashOnDelivery: OptionalNullable(AllegroMoneyValueSchema),
      insurance: OptionalNullable(AllegroMoneyValueSchema),
      additionalServices: OptionalNullable(Type.Array(Type.String())),
      additionalProperties: OptionalNullable(
        Type.Record(Type.String(), Type.String()),
      ),
    }),
  ),
  deliveryOptions: OptionalNullable(Type.Array(AllegroDeliveryOptionSchema)),
});
export type AllegroDeliveryProposalsResponse = Static<
  typeof AllegroDeliveryProposalsResponseSchema
>;

export const allegroDeliveryProposalsValidator: SchemaValidator<
  typeof AllegroDeliveryProposalsResponseSchema
> = createSchemaValidator(AllegroDeliveryProposalsResponseSchema);

export const AllegroCancelShipmentCommandResponseSchema = Type.Object({
  commandId: Type.String(),
  status: OptionalNullable(
    Type.Union([
      Type.Literal("IN_PROGRESS"),
      Type.Literal("SUCCESS"),
      Type.Literal("ERROR"),
    ]),
  ),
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
export type AllegroCancelShipmentCommandResponse = Static<
  typeof AllegroCancelShipmentCommandResponseSchema
>;

export const allegroCancelShipmentCommandValidator: SchemaValidator<
  typeof AllegroCancelShipmentCommandResponseSchema
> = createSchemaValidator(AllegroCancelShipmentCommandResponseSchema);

export const AllegroPickupTimeSchema = Type.Object({
  date: Type.String(),
  minTime: OptionalNullable(Type.String()),
  maxTime: OptionalNullable(Type.String()),
});
export type AllegroPickupTime = Static<typeof AllegroPickupTimeSchema>;

export const AllegroPickupProposalsResponseSchema = Type.Object({
  pickupTimes: OptionalNullable(Type.Array(AllegroPickupTimeSchema)),
});
export type AllegroPickupProposalsResponse = Static<
  typeof AllegroPickupProposalsResponseSchema
>;

export const allegroPickupProposalsValidator: SchemaValidator<
  typeof AllegroPickupProposalsResponseSchema
> = createSchemaValidator(AllegroPickupProposalsResponseSchema);

export const AllegroCreatePickupCommandResponseSchema = Type.Object({
  commandId: Type.String(),
  status: OptionalNullable(
    Type.Union([
      Type.Literal("IN_PROGRESS"),
      Type.Literal("SUCCESS"),
      Type.Literal("ERROR"),
    ]),
  ),
  pickupId: OptionalNullable(Type.String()),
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
export type AllegroCreatePickupCommandResponse = Static<
  typeof AllegroCreatePickupCommandResponseSchema
>;

export const allegroCreatePickupCommandValidator: SchemaValidator<
  typeof AllegroCreatePickupCommandResponseSchema
> = createSchemaValidator(AllegroCreatePickupCommandResponseSchema);

export const AllegroCarrierTrackingHistoryEntrySchema = Type.Object({
  occurredAt: OptionalNullable(Type.String()),
  code: OptionalNullable(Type.String()),
  description: OptionalNullable(Type.String()),
});

export const AllegroCarrierTrackingWaybillSchema = Type.Object({
  waybill: Type.String(),
  trackingDetails: OptionalNullable(
    Type.Object({
      statuses: OptionalNullable(
        Type.Array(AllegroCarrierTrackingHistoryEntrySchema),
      ),
      createdAt: OptionalNullable(Type.String()),
      updatedAt: OptionalNullable(Type.String()),
    }),
  ),
});

export const AllegroCarrierTrackingResponseSchema = Type.Object({
  carrierId: OptionalNullable(Type.String()),
  waybills: Type.Array(AllegroCarrierTrackingWaybillSchema),
});
export type AllegroCarrierTrackingResponse = Static<
  typeof AllegroCarrierTrackingResponseSchema
>;

export const allegroCarrierTrackingValidator: SchemaValidator<
  typeof AllegroCarrierTrackingResponseSchema
> = createSchemaValidator(AllegroCarrierTrackingResponseSchema);
