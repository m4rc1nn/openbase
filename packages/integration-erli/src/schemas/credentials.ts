import {
  ErliCredentialsSchema,
  type ErliCredentials,
} from "@openbase/contracts";
import { createSchemaValidator } from "@openbase/integrations-core";

export { ErliCredentialsSchema, type ErliCredentials };

export const erliCredentialsValidator = createSchemaValidator(
  ErliCredentialsSchema,
);
