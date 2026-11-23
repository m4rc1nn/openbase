import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";
import {
  AllegroAddressSchema,
  AllegroBuyerSchema,
  AllegroPriceSchema,
} from "./common.js";

export const AllegroOfferSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  external: Type.Optional(
    Type.Object({
      id: Type.Optional(Type.String()),
    }),
  ),
});
export type AllegroOffer = Static<typeof AllegroOfferSchema>;

export const AllegroLineItemSchema = Type.Object({
  id: Type.String(),
  offer: AllegroOfferSchema,
  quantity: Type.Number({ minimum: 1 }),
  price: AllegroPriceSchema,
  reconciliation: Type.Optional(
    Type.Object({
      value: Type.Optional(AllegroPriceSchema),
    }),
  ),
});
export type AllegroLineItem = Static<typeof AllegroLineItemSchema>;

export const AllegroPaymentSchema = Type.Object({
  id: Type.String(),
  type: Type.String(),
  provider: Type.Optional(Type.String()),
  finishedAt: Type.Optional(Type.String()),
  paidAmount: Type.Optional(AllegroPriceSchema),
});
export type AllegroPayment = Static<typeof AllegroPaymentSchema>;

export const AllegroDeliverySchema = Type.Object({
  address: Type.Optional(AllegroAddressSchema),
  method: Type.Optional(
    Type.Object({
      id: Type.String(),
      name: Type.String(),
    }),
  ),
  pickupPoint: Type.Optional(
    Type.Object({
      id: Type.String(),
      name: Type.String(),
      description: Type.Optional(Type.String()),
      address: Type.Optional(
        Type.Object({
          street: Type.String(),
          zipCode: Type.String(),
          city: Type.String(),
        }),
      ),
    }),
  ),
  cost: Type.Optional(AllegroPriceSchema),
});
export type AllegroDelivery = Static<typeof AllegroDeliverySchema>;

export const AllegroInvoiceSchema = Type.Object({
  required: Type.Boolean(),
  address: Type.Optional(
    Type.Object({
      street: Type.String(),
      city: Type.String(),
      zipCode: Type.String(),
      countryCode: Type.String(),
      company: Type.Optional(
        Type.Object({
          name: Type.String(),
          taxId: Type.String(),
        }),
      ),
      naturalPerson: Type.Optional(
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
  payment: Type.Optional(AllegroPaymentSchema),
  delivery: Type.Optional(AllegroDeliverySchema),
  invoice: Type.Optional(AllegroInvoiceSchema),
  lineItems: Type.Array(AllegroLineItemSchema),
  summary: Type.Object({
    totalToPay: AllegroPriceSchema,
  }),
  updatedAt: Type.String(),
});
export type AllegroCheckoutForm = Static<typeof AllegroCheckoutFormSchema>;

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
