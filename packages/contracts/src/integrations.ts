import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

export enum IntegrationType {
  MARKETPLACE = "MARKETPLACE",
  COURIER = "COURIER",
  INVOICE = "INVOICE",
}

export enum IntegrationStatus {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
  ERROR = "ERROR",
}

export enum CoreIntegrationProvider {
  ALLEGRO = "ALLEGRO",
  INPOST = "INPOST",
}

export type IntegrationProviderId = CoreIntegrationProvider | (string & {});

export const IntegrationTypeSchema = Type.Enum(IntegrationType);
export type IntegrationTypeDto = Static<typeof IntegrationTypeSchema>;

export const IntegrationStatusSchema = Type.Enum(IntegrationStatus);
export type IntegrationStatusDto = Static<typeof IntegrationStatusSchema>;

export const IntegrationProviderSchema = Type.String({ minLength: 1 });
export type IntegrationProviderDto = Static<typeof IntegrationProviderSchema>;

export const EncryptedCredentialsSchema = Type.Object(
  {
    ciphertext: Type.String(),
    iv: Type.String(),
    tag: Type.String(),
  },
  { additionalProperties: false },
);
export type EncryptedCredentialsDto = Static<typeof EncryptedCredentialsSchema>;

export const IntegrationSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1 }),
    type: IntegrationTypeSchema,
    provider: IntegrationProviderSchema,
    status: IntegrationStatusSchema,
    config: Type.Record(Type.String(), Type.Unknown()),
    lastSyncAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type Integration = Static<typeof IntegrationSchema>;

export const CreateIntegrationRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    type: IntegrationTypeSchema,
    provider: Type.String({ minLength: 1, maxLength: 64 }),
    credentials: Type.Record(Type.String(), Type.Unknown(), {
      minProperties: 1,
    }),
    config: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type CreateIntegrationRequest = Static<
  typeof CreateIntegrationRequestSchema
>;

export const UpdateIntegrationRequestSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    status: Type.Optional(IntegrationStatusSchema),
    credentials: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), { minProperties: 1 }),
    ),
    config: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type UpdateIntegrationRequest = Static<
  typeof UpdateIntegrationRequestSchema
>;

export const ListIntegrationsResponseSchema = Type.Object(
  {
    data: Type.Array(IntegrationSchema),
  },
  { additionalProperties: false },
);
export type ListIntegrationsResponse = Static<
  typeof ListIntegrationsResponseSchema
>;

export const AllegroCredentialsSchema = Type.Object({
  accessToken: Type.String({ minLength: 1 }),
  webhookSecret: Type.Optional(Type.String({ minLength: 1 })),
  baseUrl: Type.Optional(Type.String({ minLength: 1 })),
  accountId: Type.Optional(Type.String()),
  integrationId: Type.Optional(Type.String()),
});
export type AllegroCredentials = Static<typeof AllegroCredentialsSchema>;

export const InPostCredentialsSchema = Type.Object({
  token: Type.String({ minLength: 1 }),
  organizationId: Type.String({ minLength: 1 }),
  webhookSecret: Type.Optional(Type.String({ minLength: 1 })),
  baseUrl: Type.Optional(Type.String({ minLength: 1 })),
});
export type InPostCredentials = Static<typeof InPostCredentialsSchema>;

export type AllegroCredentialField =
  | "accessToken"
  | "webhookSecret"
  | "baseUrl"
  | "accountId"
  | "integrationId"
  | "root";

export type InPostCredentialField =
  "token" | "organizationId" | "webhookSecret" | "baseUrl" | "root";

export interface CredentialValidationIssue<TField extends string> {
  readonly field: TField;
  readonly message: string;
}

export type CredentialValidationResult<TValue, TField extends string> =
  | { readonly valid: true; readonly value: TValue }
  | {
      readonly valid: false;
      readonly errors: readonly CredentialValidationIssue<TField>[];
    };

function toAllegroCredentialField(path: string): AllegroCredentialField {
  switch (path) {
    case "/accessToken":
      return "accessToken";
    case "/webhookSecret":
      return "webhookSecret";
    case "/baseUrl":
      return "baseUrl";
    case "/accountId":
      return "accountId";
    case "/integrationId":
      return "integrationId";
    default:
      return "root";
  }
}

function toInPostCredentialField(path: string): InPostCredentialField {
  switch (path) {
    case "/token":
      return "token";
    case "/organizationId":
      return "organizationId";
    case "/webhookSecret":
      return "webhookSecret";
    case "/baseUrl":
      return "baseUrl";
    default:
      return "root";
  }
}

export function validateAllegroCredentials(
  candidate: unknown,
): CredentialValidationResult<AllegroCredentials, AllegroCredentialField> {
  if (Value.Check(AllegroCredentialsSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(AllegroCredentialsSchema, candidate)];
  const seen = new Set<AllegroCredentialField>();
  const errors: CredentialValidationIssue<AllegroCredentialField>[] = [];

  for (const err of rawErrors) {
    const field = toAllegroCredentialField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}

export function validateInPostCredentials(
  candidate: unknown,
): CredentialValidationResult<InPostCredentials, InPostCredentialField> {
  if (Value.Check(InPostCredentialsSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(InPostCredentialsSchema, candidate)];
  const seen = new Set<InPostCredentialField>();
  const errors: CredentialValidationIssue<InPostCredentialField>[] = [];

  for (const err of rawErrors) {
    const field = toInPostCredentialField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}
