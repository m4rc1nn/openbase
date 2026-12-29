import { Type, type Static, type TSchema } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";

const Nullable = <T extends TSchema>(schema: T) =>
  Type.Union([schema, Type.Null()]);
const OptionalNullable = <T extends TSchema>(schema: T) =>
  Type.Optional(Nullable(schema));

export const ErliProductImageSchema = Type.Object({
  url: Type.String(),
  internalUrl: OptionalNullable(Type.String()),
  isVariantImage: OptionalNullable(Type.Boolean()),
});

export const ErliProductSchema = Type.Object({
  externalId: Type.Union([Type.String(), Type.Number()]),
  marketplaceId: Type.Integer(),
  name: Type.String(),
  ean: OptionalNullable(Type.String()),
  sku: OptionalNullable(Type.String()),
  price: Type.Integer(),
  currency: Type.String(),
  taxRate: OptionalNullable(Type.String()),
  stock: Type.Integer(),
  status: OptionalNullable(
    Type.Union([Type.Literal("active"), Type.Literal("inactive")]),
  ),
  archived: OptionalNullable(Type.Boolean()),
  slug: Type.String(),
  images: Type.Array(ErliProductImageSchema),
  baseMarket: OptionalNullable(Type.String()),
  created: OptionalNullable(Type.String()),
  updated: OptionalNullable(Type.String()),
});
export type ErliProduct = Static<typeof ErliProductSchema>;

export const ErliProductsSearchResponseSchema = Type.Array(ErliProductSchema);
export type ErliProductsSearchResponse = Static<
  typeof ErliProductsSearchResponseSchema
>;

export const ErliBatchUpdateItemErrorSchema = Type.Object({
  name: Type.String(),
  message: Type.String(),
  failureType: OptionalNullable(Type.String()),
  errorCode: OptionalNullable(Type.String()),
  polishMessage: OptionalNullable(Type.String()),
});

export const ErliBatchUpdateItemResultSchema = Type.Object({
  externalId: Type.String(),
  status: Type.Number(),
  result: OptionalNullable(
    Type.Object({
      updatedFields: Type.Optional(Type.Array(Type.String())),
    }),
  ),
  error: OptionalNullable(ErliBatchUpdateItemErrorSchema),
});
export type ErliBatchUpdateItemResult = Static<
  typeof ErliBatchUpdateItemResultSchema
>;

export const ErliBatchUpdateResponseSchema = Type.Array(
  ErliBatchUpdateItemResultSchema,
);

export const erliProductsSearchResponseValidator = createSchemaValidator(
  ErliProductsSearchResponseSchema,
);
export const erliBatchUpdateResponseValidator = createSchemaValidator(
  ErliBatchUpdateResponseSchema,
);
