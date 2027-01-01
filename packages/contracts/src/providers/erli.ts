import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type {
  CredentialValidationIssue,
  CredentialValidationResult,
} from "../integrations";

export const ErliCredentialsSchema = Type.Object({
  apiKey: Type.String({ minLength: 1 }),
  webhookSecret: Type.Optional(Type.String({ minLength: 1 })),
  baseUrl: Type.Optional(Type.String({ minLength: 1 })),
  accountId: Type.Optional(Type.String()),
  integrationId: Type.Optional(Type.String()),
  overrideFrozenStock: Type.Optional(Type.Boolean()),
});
export type ErliCredentials = Static<typeof ErliCredentialsSchema>;

export type ErliCredentialField =
  | "apiKey"
  | "webhookSecret"
  | "baseUrl"
  | "accountId"
  | "integrationId"
  | "overrideFrozenStock"
  | "root";

function toErliCredentialField(path: string): ErliCredentialField {
  switch (path) {
    case "/apiKey":
      return "apiKey";
    case "/webhookSecret":
      return "webhookSecret";
    case "/baseUrl":
      return "baseUrl";
    case "/accountId":
      return "accountId";
    case "/integrationId":
      return "integrationId";
    case "/overrideFrozenStock":
      return "overrideFrozenStock";
    default:
      return "root";
  }
}

export function validateErliCredentials(
  candidate: unknown,
): CredentialValidationResult<ErliCredentials, ErliCredentialField> {
  if (Value.Check(ErliCredentialsSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(ErliCredentialsSchema, candidate)];
  const seen = new Set<ErliCredentialField>();
  const errors: CredentialValidationIssue<ErliCredentialField>[] = [];

  for (const err of rawErrors) {
    const field = toErliCredentialField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}

export const ErliConfigSchema = Type.Object(
  {
    sandbox: Type.Optional(Type.Boolean()),
    overrideFrozenStock: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: true },
);
export type ErliConfig = Static<typeof ErliConfigSchema>;

export type ErliConfigField = "sandbox" | "overrideFrozenStock" | "root";

function toErliConfigField(path: string): ErliConfigField {
  switch (path) {
    case "/sandbox":
      return "sandbox";
    case "/overrideFrozenStock":
      return "overrideFrozenStock";
    default:
      return "root";
  }
}

export function validateErliConfig(
  candidate: unknown,
): CredentialValidationResult<ErliConfig, ErliConfigField> {
  if (Value.Check(ErliConfigSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(ErliConfigSchema, candidate)];
  const seen = new Set<ErliConfigField>();
  const errors: CredentialValidationIssue<ErliConfigField>[] = [];

  for (const err of rawErrors) {
    const field = toErliConfigField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}

export const ErliShippingCredentialsSchema = Type.Object(
  {
    mode: Type.Literal("LINKED_MARKETPLACE"),
    linkedMarketplaceIntegrationId: Type.Optional(
      Type.String({ format: "uuid" }),
    ),
  },
  { additionalProperties: false },
);
export type ErliShippingCredentials = Static<
  typeof ErliShippingCredentialsSchema
>;

export type ErliShippingCredentialField =
  "mode" | "linkedMarketplaceIntegrationId" | "root";

function toErliShippingCredentialField(
  path: string,
): ErliShippingCredentialField {
  switch (path) {
    case "/mode":
      return "mode";
    case "/linkedMarketplaceIntegrationId":
      return "linkedMarketplaceIntegrationId";
    default:
      return "root";
  }
}

export function validateErliShippingCredentials(
  candidate: unknown,
): CredentialValidationResult<
  ErliShippingCredentials,
  ErliShippingCredentialField
> {
  if (Value.Check(ErliShippingCredentialsSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(ErliShippingCredentialsSchema, candidate)];
  const seen = new Set<ErliShippingCredentialField>();
  const errors: CredentialValidationIssue<ErliShippingCredentialField>[] = [];

  for (const err of rawErrors) {
    const field = toErliShippingCredentialField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}

export const ErliShippingConfigSchema = Type.Object(
  {
    sandbox: Type.Optional(Type.Boolean()),
    linkedMarketplaceIntegrationId: Type.Optional(
      Type.String({ format: "uuid" }),
    ),
    defaultPostingPointId: Type.Optional(
      Type.Union([
        Type.Integer({ minimum: 1 }),
        Type.String({ pattern: "^[1-9]\\d*$" }),
      ]),
    ),
    additionalInformationTemplate: Type.Optional(
      Type.String({ minLength: 3, maxLength: 100 }),
    ),
  },
  { additionalProperties: true },
);
export type ErliShippingConfig = Static<typeof ErliShippingConfigSchema>;

export type ErliShippingConfigField =
  | "sandbox"
  | "linkedMarketplaceIntegrationId"
  | "defaultPostingPointId"
  | "additionalInformationTemplate"
  | "root";

function toErliShippingConfigField(path: string): ErliShippingConfigField {
  switch (path) {
    case "/sandbox":
      return "sandbox";
    case "/linkedMarketplaceIntegrationId":
      return "linkedMarketplaceIntegrationId";
    case "/defaultPostingPointId":
      return "defaultPostingPointId";
    case "/additionalInformationTemplate":
      return "additionalInformationTemplate";
    default:
      return "root";
  }
}

export function validateErliShippingConfig(
  candidate: unknown,
): CredentialValidationResult<ErliShippingConfig, ErliShippingConfigField> {
  if (Value.Check(ErliShippingConfigSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(ErliShippingConfigSchema, candidate)];
  const seen = new Set<ErliShippingConfigField>();
  const errors: CredentialValidationIssue<ErliShippingConfigField>[] = [];

  for (const err of rawErrors) {
    const field = toErliShippingConfigField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}
