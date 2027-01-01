import { Type, type Static } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";

export const ErliShopCompanySchema = Type.Object({
  nip: Type.String(),
  name: Type.String(),
});

export const ErliShopMeSchema = Type.Object({
  id: Type.Integer(),
  name: Type.String(),
  active: Type.Boolean(),
  externalMatchingPolicy: Type.Optional(Type.String()),
  scopes: Type.Array(Type.String()),
  markets: Type.Array(Type.String()),
  company: Type.Optional(ErliShopCompanySchema),
});
export type ErliShopMe = Static<typeof ErliShopMeSchema>;

export const erliShopMeValidator = createSchemaValidator(ErliShopMeSchema);
