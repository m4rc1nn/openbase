import { Type, type Static } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";

export const AllegroSaleOfferPriceSchema = Type.Object(
  {
    amount: Type.String(),
    currency: Type.String(),
  },
  { additionalProperties: true },
);

export const AllegroSaleOfferSchema = Type.Object(
  {
    id: Type.String(),
    name: Type.String(),
    external: Type.Optional(
      Type.Union([
        Type.Object(
          {
            id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          },
          { additionalProperties: true },
        ),
        Type.Null(),
      ]),
    ),
    sellingMode: Type.Optional(
      Type.Object(
        {
          price: Type.Optional(AllegroSaleOfferPriceSchema),
        },
        { additionalProperties: true },
      ),
    ),
    stock: Type.Optional(
      Type.Object(
        {
          available: Type.Integer(),
        },
        { additionalProperties: true },
      ),
    ),
    publication: Type.Optional(
      Type.Object(
        {
          status: Type.Optional(Type.String()),
        },
        { additionalProperties: true },
      ),
    ),
    primaryImage: Type.Optional(
      Type.Union([
        Type.Object(
          {
            url: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          },
          { additionalProperties: true },
        ),
        Type.Null(),
      ]),
    ),
  },
  { additionalProperties: true },
);
export type AllegroSaleOffer = Static<typeof AllegroSaleOfferSchema>;

export const AllegroSaleOffersResponseSchema = Type.Object(
  {
    offers: Type.Array(AllegroSaleOfferSchema),
    count: Type.Optional(Type.Integer()),
    totalCount: Type.Optional(Type.Integer()),
  },
  { additionalProperties: true },
);
export type AllegroSaleOffersResponse = Static<
  typeof AllegroSaleOffersResponseSchema
>;

export const allegroSaleOffersResponseValidator = createSchemaValidator(
  AllegroSaleOffersResponseSchema,
);
