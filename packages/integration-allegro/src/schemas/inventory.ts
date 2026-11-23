import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export const AllegroOfferQuantityModificationSchema = Type.Object({
  changeType: Type.Literal("FIXED"),
  value: Type.Number({ minimum: 0 }),
});

export const AllegroOfferQuantityCommandSchema = Type.Object({
  modification: AllegroOfferQuantityModificationSchema,
  offerCriteria: Type.Array(
    Type.Object({
      offers: Type.Array(Type.Object({ id: Type.String() })),
      type: Type.Literal("CONTAINS_OFFERS"),
    }),
  ),
});
export type AllegroOfferQuantityCommand = Static<
  typeof AllegroOfferQuantityCommandSchema
>;

export const allegroOfferQuantityCommandValidator: SchemaValidator<
  typeof AllegroOfferQuantityCommandSchema
> = createSchemaValidator(AllegroOfferQuantityCommandSchema);
