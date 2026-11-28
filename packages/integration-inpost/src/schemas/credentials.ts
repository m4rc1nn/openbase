import {
  InPostCredentialsSchema,
  type InPostCredentials,
} from "@openbase/contracts";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export { InPostCredentialsSchema, type InPostCredentials };

export const inPostCredentialsValidator: SchemaValidator<
  typeof InPostCredentialsSchema
> = createSchemaValidator(InPostCredentialsSchema);
