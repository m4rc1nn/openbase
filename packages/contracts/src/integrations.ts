import { Type, type Static } from "@sinclair/typebox";

export const INTEGRATION_TYPES = ["MARKETPLACE", "COURIER", "INVOICE"] as const;
export enum IntegrationType {
  MARKETPLACE = "MARKETPLACE",
  COURIER = "COURIER",
  INVOICE = "INVOICE",
}

export const INTEGRATION_STATUSES = ["ACTIVE", "INACTIVE", "ERROR"] as const;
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
  readonly supportedCodCurrencies?: readonly string[];
  readonly supportsDeliveryProposals?: boolean;
  readonly supportsProtocolPdf?: boolean;
  readonly supportsPickupScheduling?: boolean;
  readonly isDeliveryMethodSupported?: (
    deliveryMethodId: string | null | undefined,
  ) => boolean;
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
  ERLI = "ERLI",
  ERLI_SHIPPING = "ERLI_SHIPPING",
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
  [CoreIntegrationProvider.ERLI]: {
    production: "https://erli.pl/svc/shop-api",
    sandbox: "https://sandbox.erli.dev/svc/shop-api",
  },
  [CoreIntegrationProvider.ERLI_SHIPPING]: {
    production: "https://erli.pl/svc/shop-api",
    sandbox: "https://sandbox.erli.dev/svc/shop-api",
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
  [CoreIntegrationProvider.ERLI]: IntegrationType.MARKETPLACE,
  [CoreIntegrationProvider.ERLI_SHIPPING]: IntegrationType.COURIER,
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
  if (normalized === CoreIntegrationProvider.ERLI) {
    return CORE_PROVIDER_TYPES[CoreIntegrationProvider.ERLI];
  }
  if (normalized === CoreIntegrationProvider.ERLI_SHIPPING) {
    return CORE_PROVIDER_TYPES[CoreIntegrationProvider.ERLI_SHIPPING];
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
    if (normalized === CoreIntegrationProvider.ERLI) {
      return PROVIDER_BASE_URLS[CoreIntegrationProvider.ERLI].sandbox;
    }
    if (normalized === CoreIntegrationProvider.ERLI_SHIPPING) {
      return PROVIDER_BASE_URLS[CoreIntegrationProvider.ERLI_SHIPPING].sandbox;
    }
    if (normalized === CoreIntegrationProvider.INPOST) {
      return PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].sandbox;
    }
  }

  return undefined;
}

export interface IntegrationConfig {
  readonly sandbox?: boolean;
  readonly authMode?: "oauth" | "manual";
  readonly hasRefreshToken?: boolean;
  readonly tokenExpiresAt?: string;
  readonly authError?: string | null;
  readonly linkedMarketplaceIntegrationId?: string;
  readonly allegroLastEventId?: string;
  readonly overrideFrozenStock?: boolean;
  readonly [key: string]: unknown;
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

export const ORDER_SYNC_RUN_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
] as const;
export enum OrderSyncRunStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
}
export const OrderSyncRunStatusSchema = Type.Enum(OrderSyncRunStatus);

export const ORDER_SYNC_TRIGGER_SOURCES = [
  "MANUAL",
  "INITIAL",
  "SCHEDULED",
] as const;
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
