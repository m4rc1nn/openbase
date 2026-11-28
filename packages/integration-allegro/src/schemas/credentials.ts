import {
  AllegroCredentialsSchema,
  type AllegroCredentials,
} from "@openbase/contracts";
import {
  createSchemaValidator,
  type SchemaValidator,
} from "@openbase/integrations-core";

export { AllegroCredentialsSchema, type AllegroCredentials };

export const allegroCredentialsValidator: SchemaValidator<
  typeof AllegroCredentialsSchema
> = createSchemaValidator(AllegroCredentialsSchema);
