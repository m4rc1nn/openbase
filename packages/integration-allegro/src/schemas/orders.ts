import { Type, type Static, type TSchema } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";
import {
  AllegroAddressSchema,
  AllegroBuyerSchema,
  AllegroPriceSchema,
} from "./common";

const Nullable = <T extends TSchema>(schema: T) =>
  Type.Optional(Type.Union([schema, Type.Null()]));

export const AllegroOfferSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  external: Nullable(
    Type.Object({
      id: Nullable(Type.String()),
    }),
  ),
});
export type AllegroOffer = Static<typeof AllegroOfferSchema>;

export const AllegroLineItemSchema = Type.Object({
  id: Type.String(),
  offer: AllegroOfferSchema,
  quantity: Type.Number({ minimum: 1 }),
  price: AllegroPriceSchema,
  reconciliation: Nullable(
    Type.Object({
      value: Nullable(AllegroPriceSchema),
    }),
  ),
});
export type AllegroLineItem = Static<typeof AllegroLineItemSchema>;

export const AllegroPaymentSchema = Type.Object({
  id: Type.String(),
  type: Type.String(),
  provider: Nullable(Type.String()),
  finishedAt: Nullable(Type.String()),
  paidAmount: Nullable(AllegroPriceSchema),
});
export type AllegroPayment = Static<typeof AllegroPaymentSchema>;

export const AllegroDeliverySchema = Type.Object({
  address: Nullable(AllegroAddressSchema),
  method: Nullable(
    Type.Object({
      id: Type.String(),
      name: Type.String(),
    }),
  ),
  pickupPoint: Nullable(
    Type.Object({
      id: Type.String(),
      name: Type.String(),
      description: Nullable(Type.String()),
      address: Nullable(
        Type.Object({
          street: Type.String(),
          zipCode: Type.String(),
          city: Type.String(),
        }),
      ),
    }),
  ),
  cost: Nullable(AllegroPriceSchema),
});
export type AllegroDelivery = Static<typeof AllegroDeliverySchema>;

export const AllegroInvoiceSchema = Type.Object({
  required: Type.Boolean(),
  address: Nullable(
    Type.Object({
      street: Type.String(),
      city: Type.String(),
      zipCode: Type.String(),
      countryCode: Type.String(),
      company: Nullable(
        Type.Object({
          name: Type.String(),
          taxId: Type.String(),
        }),
      ),
      naturalPerson: Nullable(
        Type.Object({
          firstName: Type.String(),
          lastName: Type.String(),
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
  payment: Nullable(AllegroPaymentSchema),
  delivery: Nullable(AllegroDeliverySchema),
  invoice: Nullable(AllegroInvoiceSchema),
  lineItems: Type.Array(AllegroLineItemSchema),
  fulfillment: Nullable(
    Type.Object({
      status: Nullable(Type.String()),
    }),
  ),
  summary: Type.Object({
    totalToPay: AllegroPriceSchema,
  }),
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
