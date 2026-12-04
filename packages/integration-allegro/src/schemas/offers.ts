import { Type, type Static } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";
import { OptionalNullable } from "./common";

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
    external: OptionalNullable(
      Type.Object(
        {
          id: OptionalNullable(Type.String()),
        },
        { additionalProperties: true },
      ),
    ),
    sellingMode: OptionalNullable(
      Type.Object(
        {
          price: OptionalNullable(AllegroSaleOfferPriceSchema),
        },
        { additionalProperties: true },
      ),
    ),
    stock: OptionalNullable(
      Type.Object(
        {
          available: OptionalNullable(Type.Integer()),
        },
        { additionalProperties: true },
      ),
    ),
    publication: OptionalNullable(
      Type.Object(
        {
          status: OptionalNullable(Type.String()),
        },
        { additionalProperties: true },
      ),
    ),
    primaryImage: OptionalNullable(
      Type.Object(
        {
          url: OptionalNullable(Type.String()),
        },
        { additionalProperties: true },
      ),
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
