import { Type, type Static } from "@sinclair/typebox";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export const InPostCredentialsSchema = Type.Object({
  token: Type.String({ minLength: 1 }),
  organizationId: Type.String({ minLength: 1 }),
  baseUrl: Type.Optional(Type.String({ minLength: 1 })),
});
export type InPostCredentials = Static<typeof InPostCredentialsSchema>;

export const inPostCredentialsValidator: SchemaValidator<
  typeof InPostCredentialsSchema
> = createSchemaValidator(InPostCredentialsSchema);
