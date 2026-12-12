import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { AddressSchema } from "./orders";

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

export enum CourierBindingMode {
  MARKETPLACE_BOUND = "MARKETPLACE_BOUND",
  INDEPENDENT = "INDEPENDENT",
}

export interface CourierProviderDescriptor {
  readonly provider: string;
  readonly bindingMode: CourierBindingMode;
  readonly requiredParentProvider?: string;
  readonly inheritsParentCredentials: boolean;
  readonly maxActivePerParent: number | null;
}

export type CourierEligibilityReason =
  | "ELIGIBLE_BOUND"
  | "ELIGIBLE_INDEPENDENT"
  | "NOT_A_COURIER"
  | "INACTIVE_COURIER"
  | "MISSING_PARENT_LINK"
  | "UNKNOWN_ORDER_SOURCE"
  | "PARENT_INACTIVE"
  | "PARENT_PROVIDER_MISMATCH"
  | "PARENT_MISMATCH";

export interface EligibilityIntegrationRef {
  readonly id: string;
  readonly name?: string;
  readonly type: IntegrationType | string;
  readonly provider: string;
  readonly status: IntegrationStatus | string;
  readonly parentIntegrationId?: string | null;
  readonly config?: Readonly<Record<string, unknown>> | null;
}

export enum CoreIntegrationProvider {
  ALLEGRO = "ALLEGRO",
  ALLEGRO_WZA = "ALLEGRO_WZA",
  INPOST = "INPOST",
}

export const PROVIDER_BASE_URLS: Readonly<
  Record<
    CoreIntegrationProvider,
    { readonly production: string; readonly sandbox: string }
  >
> = {
  [CoreIntegrationProvider.ALLEGRO]: {
    production: "https://api.allegro.pl",
    sandbox: "https://api.allegro.pl.allegrosandbox.pl",
  },
  [CoreIntegrationProvider.ALLEGRO_WZA]: {
    production: "https://api.allegro.pl",
    sandbox: "https://api.allegro.pl.allegrosandbox.pl",
  },
  [CoreIntegrationProvider.INPOST]: {
    production: "https://api-shipx-pl.easypack24.net",
    sandbox: "https://sandbox-api-shipx-pl.easypack24.net",
  },
};

export const CORE_PROVIDER_TYPES: Readonly<
  Record<CoreIntegrationProvider, IntegrationType>
> = {
  [CoreIntegrationProvider.ALLEGRO]: IntegrationType.MARKETPLACE,
  [CoreIntegrationProvider.ALLEGRO_WZA]: IntegrationType.COURIER,
  [CoreIntegrationProvider.INPOST]: IntegrationType.COURIER,
};

export function getExpectedIntegrationTypeForProvider(
  provider: string,
): IntegrationType | undefined {
  const normalized = provider.trim().toUpperCase();
  if (normalized === CoreIntegrationProvider.ALLEGRO) {
    return CORE_PROVIDER_TYPES[CoreIntegrationProvider.ALLEGRO];
  }
  if (normalized === CoreIntegrationProvider.ALLEGRO_WZA) {
    return CORE_PROVIDER_TYPES[CoreIntegrationProvider.ALLEGRO_WZA];
  }
  if (normalized === CoreIntegrationProvider.INPOST) {
    return CORE_PROVIDER_TYPES[CoreIntegrationProvider.INPOST];
  }
  return undefined;
}

export function resolveIntegrationBaseUrl(
  provider: string,
  credentials: Readonly<Record<string, unknown>>,
  config?: Readonly<Record<string, unknown>> | null,
): string | undefined {
  const explicit = credentials["baseUrl"];
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    return explicit.trim();
  }

  if (config?.["sandbox"] === true) {
    const normalized = provider.trim().toUpperCase();
    if (normalized === CoreIntegrationProvider.ALLEGRO) {
      return PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].sandbox;
    }
    if (normalized === CoreIntegrationProvider.ALLEGRO_WZA) {
      return PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO_WZA].sandbox;
    }
    if (normalized === CoreIntegrationProvider.INPOST) {
      return PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].sandbox;
    }
  }

  return undefined;
}

export type IntegrationProviderId = CoreIntegrationProvider | (string & {});

export const IntegrationTypeSchema = Type.Enum(IntegrationType);
export type IntegrationTypeDto = Static<typeof IntegrationTypeSchema>;

export const IntegrationStatusSchema = Type.Enum(IntegrationStatus);
export type IntegrationStatusDto = Static<typeof IntegrationStatusSchema>;

export const CourierBindingModeSchema = Type.Enum(CourierBindingMode);
export type CourierBindingModeDto = Static<typeof CourierBindingModeSchema>;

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
    parentIntegrationId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    bindingMode: Type.Optional(
      Type.Union([CourierBindingModeSchema, Type.Null()]),
    ),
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
    parentIntegrationId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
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
    parentIntegrationId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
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

/**
 * Lightweight, secret- and config-free integration summary safe to expose to
 * operational roles (e.g. `warehouse_picker`) for courier selection and
 * marketplace channel labels without granting `integrations:read`.
 */
export const IntegrationSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1 }),
    type: IntegrationTypeSchema,
    provider: IntegrationProviderSchema,
    status: IntegrationStatusSchema,
    parentIntegrationId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    bindingMode: Type.Optional(
      Type.Union([CourierBindingModeSchema, Type.Null()]),
    ),
    lastSyncAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export type IntegrationSummary = Static<typeof IntegrationSummarySchema>;

export const ListIntegrationSummariesResponseSchema = Type.Object(
  {
    data: Type.Array(IntegrationSummarySchema),
  },
  { additionalProperties: false },
);
export type ListIntegrationSummariesResponse = Static<
  typeof ListIntegrationSummariesResponseSchema
>;

export enum OrderSyncRunStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
}
export const OrderSyncRunStatusSchema = Type.Enum(OrderSyncRunStatus);

export enum OrderSyncTriggerSource {
  MANUAL = "MANUAL",
  INITIAL = "INITIAL",
  SCHEDULED = "SCHEDULED",
}
export const OrderSyncTriggerSourceSchema = Type.Enum(OrderSyncTriggerSource);

export const OrderSyncRunSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    outboxEventId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    workflowId: Type.Union([Type.String(), Type.Null()]),
    triggerSource: OrderSyncTriggerSourceSchema,
    status: OrderSyncRunStatusSchema,
    fetchedCount: Type.Integer(),
    persistedCount: Type.Integer(),
    pagesProcessed: Type.Integer(),
    lastProcessedCursor: Type.Union([Type.String(), Type.Null()]),
    startedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    completedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    errorCode: Type.Union([Type.String(), Type.Null()]),
    errorMessage: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type OrderSyncRun = Static<typeof OrderSyncRunSchema>;

export const ListOrderSyncRunsResponseSchema = Type.Object(
  {
    data: Type.Array(OrderSyncRunSchema),
  },
  { additionalProperties: false },
);
export type ListOrderSyncRunsResponse = Static<
  typeof ListOrderSyncRunsResponseSchema
>;

export const SyncIntegrationResponseSchema = OrderSyncRunSchema;
export type SyncIntegrationResponse = OrderSyncRun;

export const SyncIntegrationStatusResponseSchema = OrderSyncRunSchema;
export type SyncIntegrationStatusResponse = OrderSyncRun;

export const AllegroCredentialsSchema = Type.Object({
  accessToken: Type.String({ minLength: 1 }),
  refreshToken: Type.Optional(Type.String({ minLength: 1 })),
  clientId: Type.Optional(Type.String({ minLength: 1 })),
  clientSecret: Type.Optional(Type.String({ minLength: 1 })),
  tokenExpiresAt: Type.Optional(
    Type.Union([Type.Number(), Type.String({ minLength: 1 })]),
  ),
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
  | "refreshToken"
  | "clientId"
  | "clientSecret"
  | "tokenExpiresAt"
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
    case "/refreshToken":
      return "refreshToken";
    case "/clientId":
      return "clientId";
    case "/clientSecret":
      return "clientSecret";
    case "/tokenExpiresAt":
      return "tokenExpiresAt";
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

export const AllegroOAuthConfigResponseSchema = Type.Object(
  {
    configured: Type.Boolean(),
    defaultRedirectUri: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type AllegroOAuthConfigResponse = Static<
  typeof AllegroOAuthConfigResponseSchema
>;

export const AllegroOAuthStartRequestSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    sandbox: Type.Optional(Type.Boolean()),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    redirectUri: Type.Optional(Type.String({ minLength: 1 })),
    clientId: Type.Optional(Type.String({ minLength: 1 })),
    clientSecret: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
export type AllegroOAuthStartRequest = Static<
  typeof AllegroOAuthStartRequestSchema
>;

export const AllegroOAuthStartResponseSchema = Type.Object(
  {
    authorizeUrl: Type.String({ minLength: 1 }),
    redirectUri: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type AllegroOAuthStartResponse = Static<
  typeof AllegroOAuthStartResponseSchema
>;

export const AllegroOAuthExchangeRequestSchema = Type.Object(
  {
    code: Type.String({ minLength: 1 }),
    state: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type AllegroOAuthExchangeRequest = Static<
  typeof AllegroOAuthExchangeRequestSchema
>;

export const AllegroOAuthExchangeResponseSchema = Type.Object(
  {
    integration: IntegrationSchema,
    mode: Type.Union([Type.Literal("created"), Type.Literal("reconnected")]),
  },
  { additionalProperties: false },
);
export type AllegroOAuthExchangeResponse = Static<
  typeof AllegroOAuthExchangeResponseSchema
>;

/**
 * Validates IBAN syntax and Mod-97 checksum.
 * Note: Allegro WzA additionally requires the IBAN to match the bank account
 * configured in the seller's Allegro payout settings; Mod-97 alone cannot
 * confirm ownership or payout-account matching on Allegro.
 */
export function isValidIbanSyntax(rawIban: string): boolean {
  const normalized = rawIban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(normalized)) {
    return false;
  }

  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i += 1) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      remainder = (remainder * 10 + (ch - 48)) % 97;
    } else if (ch >= 65 && ch <= 90) {
      const value = ch - 55;
      remainder = (remainder * 100 + value) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

export const AllegroWzaCredentialsSchema = Type.Object(
  {
    mode: Type.Literal("LINKED_MARKETPLACE"),
    linkedMarketplaceIntegrationId: Type.Optional(
      Type.String({ format: "uuid" }),
    ),
  },
  { additionalProperties: false },
);
export type AllegroWzaCredentials = Static<typeof AllegroWzaCredentialsSchema>;

export type AllegroWzaCredentialField =
  "mode" | "linkedMarketplaceIntegrationId" | "root";

function toAllegroWzaCredentialField(path: string): AllegroWzaCredentialField {
  switch (path) {
    case "/mode":
      return "mode";
    case "/linkedMarketplaceIntegrationId":
      return "linkedMarketplaceIntegrationId";
    default:
      return "root";
  }
}

export function validateAllegroWzaCredentials(
  candidate: unknown,
): CredentialValidationResult<
  AllegroWzaCredentials,
  AllegroWzaCredentialField
> {
  if (Value.Check(AllegroWzaCredentialsSchema, candidate)) {
    return { valid: true, value: candidate };
  }

  const rawErrors = [...Value.Errors(AllegroWzaCredentialsSchema, candidate)];
  const seen = new Set<AllegroWzaCredentialField>();
  const errors: CredentialValidationIssue<AllegroWzaCredentialField>[] = [];

  for (const err of rawErrors) {
    const field = toAllegroWzaCredentialField(err.path);
    if (!seen.has(field)) {
      seen.add(field);
      errors.push({ field, message: err.message });
    }
  }

  return { valid: false, errors };
}

export const AllegroWzaConfigSchema = Type.Object(
  {
    linkedMarketplaceIntegrationId: Type.Optional(
      Type.String({ format: "uuid" }),
    ),
    senderAddress: Type.Optional(AddressSchema),
    defaultPickupAddress: Type.Optional(AddressSchema),
    codIban: Type.Optional(Type.String({ minLength: 15, maxLength: 34 })),
    codOwnerName: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    wzaCredentialsId: Type.Optional(
      Type.String({ minLength: 1, maxLength: 128 }),
    ),
    defaultAdditionalServices: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
        uniqueItems: true,
      }),
    ),
    defaultAdditionalProperties: Type.Optional(
      Type.Record(Type.String({ minLength: 1 }), Type.String()),
    ),
    textOnLabelTemplate: Type.Optional(Type.String({ maxLength: 100 })),
    sandbox: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: true },
);
export type AllegroWzaConfig = Static<typeof AllegroWzaConfigSchema>;

export type AllegroWzaConfigField =
  | "linkedMarketplaceIntegrationId"
  | "senderAddress"
  | "defaultPickupAddress"
  | "codIban"
  | "codOwnerName"
  | "wzaCredentialsId"
  | "defaultAdditionalServices"
  | "defaultAdditionalProperties"
  | "textOnLabelTemplate"
  | "sandbox"
  | "root";

function toAllegroWzaConfigField(path: string): AllegroWzaConfigField {
  if (path.startsWith("/senderAddress")) return "senderAddress";
  if (path.startsWith("/defaultPickupAddress")) return "defaultPickupAddress";
  if (path.startsWith("/defaultAdditionalServices")) {
    return "defaultAdditionalServices";
  }
  if (path.startsWith("/defaultAdditionalProperties")) {
    return "defaultAdditionalProperties";
  }
  switch (path) {
    case "/linkedMarketplaceIntegrationId":
      return "linkedMarketplaceIntegrationId";
    case "/codIban":
      return "codIban";
    case "/codOwnerName":
      return "codOwnerName";
    case "/wzaCredentialsId":
      return "wzaCredentialsId";
    case "/textOnLabelTemplate":
      return "textOnLabelTemplate";
    case "/sandbox":
      return "sandbox";
    default:
      return "root";
  }
}

export function validateAllegroWzaConfig(
  candidate: unknown,
): CredentialValidationResult<AllegroWzaConfig, AllegroWzaConfigField> {
  if (!Value.Check(AllegroWzaConfigSchema, candidate)) {
    const rawErrors = [...Value.Errors(AllegroWzaConfigSchema, candidate)];
    const seen = new Set<AllegroWzaConfigField>();
    const errors: CredentialValidationIssue<AllegroWzaConfigField>[] = [];

    for (const err of rawErrors) {
      const field = toAllegroWzaConfigField(err.path);
      if (!seen.has(field)) {
        seen.add(field);
        errors.push({ field, message: err.message });
      }
    }

    return { valid: false, errors };
  }

  if (
    candidate.codIban !== undefined &&
    !isValidIbanSyntax(candidate.codIban)
  ) {
    return {
      valid: false,
      errors: [
        {
          field: "codIban",
          message:
            "IBAN failed syntax/Mod-97 validation. Ensure it matches the bank account configured in Allegro payout settings.",
        },
      ],
    };
  }

  return { valid: true, value: candidate };
}

export function readLinkedMarketplaceIntegrationId(
  config: unknown,
): string | null {
  if (
    typeof config !== "object" ||
    config === null ||
    Array.isArray(config) ||
    !("linkedMarketplaceIntegrationId" in config)
  ) {
    return null;
  }
  const raw = config.linkedMarketplaceIntegrationId;
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}
