import { Type, type Static } from "@sinclair/typebox";
import { AddressSchema } from "./orders";

export const DeliveryProposalsQuerySchema = Type.Object(
  {
    courierIntegrationId: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
export type DeliveryProposalsQuery = Static<
  typeof DeliveryProposalsQuerySchema
>;

export const CourierMoneyAmountSchema = Type.Object(
  {
    amount: Type.String(),
    currency: Type.String(),
  },
  { additionalProperties: false },
);
export type CourierMoneyAmount = Static<typeof CourierMoneyAmountSchema>;

export const DeliveryOptionSchema = Type.Object(
  {
    deliveryMethodId: Type.Union([Type.String(), Type.Null()]),
    credentialsId: Type.Union([Type.String(), Type.Null()]),
    name: Type.Union([Type.String(), Type.Null()]),
    carrierId: Type.Union([Type.String(), Type.Null()]),
    owner: Type.Union([Type.String(), Type.Null()]),
    packageTypes: Type.Array(Type.String()),
    additionalServices: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.Union([Type.String(), Type.Null()]),
          description: Type.Union([Type.String(), Type.Null()]),
        },
        { additionalProperties: false },
      ),
    ),
    additionalProperties: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.Union([Type.String(), Type.Null()]),
          description: Type.Union([Type.String(), Type.Null()]),
          required: Type.Boolean(),
          options: Type.Array(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
    cashOnDeliveryLimit: Type.Union([CourierMoneyAmountSchema, Type.Null()]),
    forceRequireIban: Type.Boolean(),
    insuranceLimit: Type.Union([CourierMoneyAmountSchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type DeliveryOption = Static<typeof DeliveryOptionSchema>;

export const DeliveryProposalsResponseSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    courierIntegrationId: Type.String({ format: "uuid" }),
    linkedMarketplaceIntegrationId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    supportsMultiPackage: Type.Boolean(),
    suggestedInput: Type.Object(
      {
        deliveryMethodId: Type.Union([Type.String(), Type.Null()]),
        credentialsId: Type.Union([Type.String(), Type.Null()]),
        cashOnDelivery: Type.Union([CourierMoneyAmountSchema, Type.Null()]),
        insurance: Type.Union([CourierMoneyAmountSchema, Type.Null()]),
        additionalServices: Type.Array(Type.String()),
        additionalProperties: Type.Record(Type.String(), Type.String()),
      },
      { additionalProperties: false },
    ),
    deliveryOptions: Type.Array(DeliveryOptionSchema),
  },
  { additionalProperties: false },
);
export type DeliveryProposalsResponse = Static<
  typeof DeliveryProposalsResponseSchema
>;

export const CourierProtocolRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type CourierProtocolRequest = Static<
  typeof CourierProtocolRequestSchema
>;

export const PickupTimeSchema = Type.Object(
  {
    date: Type.String({ minLength: 1 }),
    minTime: Type.Optional(Type.String()),
    maxTime: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type PickupTime = Static<typeof PickupTimeSchema>;

export const PickupProposalsRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    address: Type.Optional(AddressSchema),
    readyDate: Type.Optional(Type.String({ minLength: 10, maxLength: 10 })),
  },
  { additionalProperties: false },
);
export type PickupProposalsRequest = Static<
  typeof PickupProposalsRequestSchema
>;

export const PickupProposalsResponseSchema = Type.Object(
  {
    pickupTimes: Type.Array(PickupTimeSchema),
    address: AddressSchema,
    carrierId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type PickupProposalsResponse = Static<
  typeof PickupProposalsResponseSchema
>;

export const CreatePickupRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    address: Type.Optional(AddressSchema),
    pickupTime: PickupTimeSchema,
  },
  { additionalProperties: false },
);
export type CreatePickupRequest = Static<typeof CreatePickupRequestSchema>;

export const CreatePickupResponseSchema = Type.Object(
  {
    commandId: Type.String(),
    pickupId: Type.Union([Type.String(), Type.Null()]),
    status: Type.Union([
      Type.Literal("IN_PROGRESS"),
      Type.Literal("SUCCESS"),
      Type.Literal("ERROR"),
    ]),
    pickupTime: PickupTimeSchema,
    address: AddressSchema,
  },
  { additionalProperties: false },
);
export type CreatePickupResponse = Static<typeof CreatePickupResponseSchema>;
