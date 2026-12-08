import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";
import {
  AllegroAddressSchema,
  AllegroBuyerSchema,
  AllegroPriceSchema,
  OptionalNullable,
} from "./common";

export const AllegroOfferSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  external: OptionalNullable(
    Type.Object({
      id: OptionalNullable(Type.String()),
    }),
  ),
});
export type AllegroOffer = Static<typeof AllegroOfferSchema>;

export const AllegroLineItemSchema = Type.Object({
  id: Type.String(),
  offer: AllegroOfferSchema,
  quantity: Type.Number({ minimum: 1 }),
  price: AllegroPriceSchema,
  boughtAt: OptionalNullable(Type.String()),
  reconciliation: OptionalNullable(
    Type.Object({
      value: OptionalNullable(AllegroPriceSchema),
    }),
  ),
});
export type AllegroLineItem = Static<typeof AllegroLineItemSchema>;

export const AllegroPaymentSchema = Type.Object({
  id: OptionalNullable(Type.String()),
  type: OptionalNullable(Type.String()),
  provider: OptionalNullable(Type.String()),
  finishedAt: OptionalNullable(Type.String()),
  paidAmount: OptionalNullable(AllegroPriceSchema),
});
export type AllegroPayment = Static<typeof AllegroPaymentSchema>;

export const AllegroCodBookedPaymentSchema = Type.Object({
  paymentId: OptionalNullable(Type.String()),
  shipmentId: OptionalNullable(Type.String()),
  paidAmount: OptionalNullable(AllegroPriceSchema),
  paidAt: OptionalNullable(Type.String()),
});
export type AllegroCodBookedPayment = Static<
  typeof AllegroCodBookedPaymentSchema
>;

export const AllegroDeliverySchema = Type.Object({
  address: OptionalNullable(AllegroAddressSchema),
  method: OptionalNullable(
    Type.Object({
      id: Type.String(),
      name: OptionalNullable(Type.String()),
    }),
  ),
  pickupPoint: OptionalNullable(
    Type.Object({
      id: Type.String(),
      name: OptionalNullable(Type.String()),
      description: OptionalNullable(Type.String()),
      address: OptionalNullable(
        Type.Object({
          street: OptionalNullable(Type.String()),
          zipCode: OptionalNullable(Type.String()),
          city: OptionalNullable(Type.String()),
        }),
      ),
    }),
  ),
  cost: OptionalNullable(AllegroPriceSchema),
  time: OptionalNullable(
    Type.Object({
      from: OptionalNullable(Type.String()),
      to: OptionalNullable(Type.String()),
      guaranteed: OptionalNullable(
        Type.Object({
          from: OptionalNullable(Type.String()),
          to: OptionalNullable(Type.String()),
        }),
      ),
      dispatch: OptionalNullable(
        Type.Object({
          from: OptionalNullable(Type.String()),
          to: OptionalNullable(Type.String()),
        }),
      ),
    }),
  ),
});
export type AllegroDelivery = Static<typeof AllegroDeliverySchema>;

export const AllegroInvoiceSchema = Type.Object({
  required: Type.Boolean(),
  address: OptionalNullable(
    Type.Object({
      street: OptionalNullable(Type.String()),
      city: OptionalNullable(Type.String()),
      zipCode: OptionalNullable(Type.String()),
      countryCode: OptionalNullable(Type.String()),
      company: OptionalNullable(
        Type.Object({
          name: OptionalNullable(Type.String()),
          taxId: OptionalNullable(Type.String()),
        }),
      ),
      naturalPerson: OptionalNullable(
        Type.Object({
          firstName: OptionalNullable(Type.String()),
          lastName: OptionalNullable(Type.String()),
        }),
      ),
    }),
  ),
});
export type AllegroInvoice = Static<typeof AllegroInvoiceSchema>;

export const AllegroCheckoutFormSchema = Type.Object({
  id: Type.String(),
  status: Type.Union([
    Type.Literal("BOUGHT"),
    Type.Literal("FILLED_IN"),
    Type.Literal("READY_FOR_PROCESSING"),
    Type.Literal("CANCELLED"),
  ]),
  buyer: AllegroBuyerSchema,
  payment: OptionalNullable(AllegroPaymentSchema),
  codBookedPayments: OptionalNullable(
    Type.Array(AllegroCodBookedPaymentSchema),
  ),
  delivery: OptionalNullable(AllegroDeliverySchema),
  invoice: OptionalNullable(AllegroInvoiceSchema),
  messageToSeller: OptionalNullable(Type.String()),
  lineItems: Type.Array(AllegroLineItemSchema),
  fulfillment: OptionalNullable(
    Type.Object({
      status: OptionalNullable(Type.String()),
    }),
  ),
  summary: OptionalNullable(
    Type.Object({
      totalToPay: OptionalNullable(AllegroPriceSchema),
    }),
  ),
  updatedAt: Type.String(),
});
export type AllegroCheckoutForm = Static<typeof AllegroCheckoutFormSchema>;

export const allegroCheckoutFormValidator: SchemaValidator<
  typeof AllegroCheckoutFormSchema
> = createSchemaValidator(AllegroCheckoutFormSchema);

export const AllegroCheckoutFormsResponseSchema = Type.Object({
  checkoutForms: Type.Array(AllegroCheckoutFormSchema),
  count: Type.Number(),
  totalCount: Type.Number(),
});
export type AllegroCheckoutFormsResponse = Static<
  typeof AllegroCheckoutFormsResponseSchema
>;

export const allegroCheckoutFormsValidator: SchemaValidator<
  typeof AllegroCheckoutFormsResponseSchema
> = createSchemaValidator(AllegroCheckoutFormsResponseSchema);

export const AllegroOrderEventStatsSchema = Type.Object({
  latestEvent: Type.Optional(
    Type.Union([
      Type.Object({
        id: Type.String(),
        occurredAt: Type.String(),
      }),
      Type.Null(),
    ]),
  ),
});
export type AllegroOrderEventStats = Static<
  typeof AllegroOrderEventStatsSchema
>;

export const allegroOrderEventStatsValidator: SchemaValidator<
  typeof AllegroOrderEventStatsSchema
> = createSchemaValidator(AllegroOrderEventStatsSchema);

export const AllegroOrderEventSchema = Type.Object({
  id: Type.String(),
  type: Type.String(),
  occurredAt: Type.String(),
  order: Type.Object({
    checkoutForm: Type.Object({
      id: Type.String(),
    }),
  }),
});
export type AllegroOrderEvent = Static<typeof AllegroOrderEventSchema>;

export const AllegroOrderEventsResponseSchema = Type.Object({
  events: Type.Array(AllegroOrderEventSchema),
});
export type AllegroOrderEventsResponse = Static<
  typeof AllegroOrderEventsResponseSchema
>;

export const allegroOrderEventsValidator: SchemaValidator<
  typeof AllegroOrderEventsResponseSchema
> = createSchemaValidator(AllegroOrderEventsResponseSchema);
