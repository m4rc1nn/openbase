import { Type, type Static } from "@sinclair/typebox";
import { LabelFormatSchema } from "./couriers";
import {
  CourierBindingModeSchema,
  IntegrationTypeSchema,
} from "./integrations";

export const PROVIDER_FIELD_KINDS = [
  "text",
  "password",
  "boolean",
  "select",
  "address",
  "parent-integration",
  "string-list",
  "key-value",
] as const;

export const ProviderFieldKindSchema = Type.Union([
  Type.Literal("text"),
  Type.Literal("password"),
  Type.Literal("boolean"),
  Type.Literal("select"),
  Type.Literal("address"),
  Type.Literal("parent-integration"),
  Type.Literal("string-list"),
  Type.Literal("key-value"),
]);
export type ProviderFieldKind = Static<typeof ProviderFieldKindSchema>;

export const ProviderFieldTargetSchema = Type.Union([
  Type.Literal("credentials"),
  Type.Literal("config"),
  Type.Literal("parentIntegrationId"),
]);
export type ProviderFieldTarget = Static<typeof ProviderFieldTargetSchema>;

export const ProviderFieldOptionSchema = Type.Object(
  {
    value: Type.String(),
    label: Type.String(),
  },
  { additionalProperties: false },
);
export type ProviderFieldOption = Static<typeof ProviderFieldOptionSchema>;

export const ProviderAuthModeSchema = Type.Union([
  Type.Literal("manual"),
  Type.Literal("oauth2"),
]);
export type ProviderAuthMode = Static<typeof ProviderAuthModeSchema>;

export const ProviderFieldSchema = Type.Object(
  {
    key: Type.String({ minLength: 1 }),
    target: ProviderFieldTargetSchema,
    kind: ProviderFieldKindSchema,
    label: Type.String({ minLength: 1 }),
    labelKey: Type.Optional(Type.String({ minLength: 1 })),
    description: Type.Optional(Type.String()),
    descriptionKey: Type.Optional(Type.String()),
    placeholder: Type.Optional(Type.String()),
    required: Type.Optional(Type.Boolean()),
    secret: Type.Optional(Type.Boolean()),
    advanced: Type.Optional(Type.Boolean()),
    defaultValue: Type.Optional(Type.Union([Type.String(), Type.Boolean()])),
    options: Type.Optional(Type.Array(ProviderFieldOptionSchema)),
    parentProvider: Type.Optional(Type.String()),
    showInModes: Type.Optional(Type.Array(ProviderAuthModeSchema)),
  },
  { additionalProperties: false },
);
export type ProviderField = Static<typeof ProviderFieldSchema>;

export const ProviderAuthCapabilitiesSchema = Type.Object(
  {
    modes: Type.Array(ProviderAuthModeSchema, { minItems: 1 }),
    oauthConfigured: Type.Optional(Type.Boolean()),
    defaultRedirectUri: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);
export type ProviderAuthCapabilities = Static<
  typeof ProviderAuthCapabilitiesSchema
>;

export const ProviderCapabilitiesSchema = Type.Object(
  {
    supportsOrderSync: Type.Optional(Type.Boolean()),
    supportsOfferSync: Type.Optional(Type.Boolean()),
    supportsInventorySync: Type.Optional(Type.Boolean()),
    supportsOrderStatusPush: Type.Optional(Type.Boolean()),
    supportsWebhooks: Type.Optional(Type.Boolean()),
    supportsLabelDownload: Type.Optional(Type.Boolean()),
    supportsPickupPoints: Type.Optional(Type.Boolean()),
    supportsDeliveryProposals: Type.Optional(Type.Boolean()),
    supportsProtocolPdf: Type.Optional(Type.Boolean()),
    supportsPickupScheduling: Type.Optional(Type.Boolean()),
    supportsMultiPackage: Type.Optional(Type.Boolean()),
    supportedLabelFormats: Type.Optional(Type.Array(LabelFormatSchema)),
    supportedCodCurrencies: Type.Optional(Type.Array(Type.String())),
  },
  { additionalProperties: false },
);
export type ProviderCapabilities = Static<typeof ProviderCapabilitiesSchema>;

export const ProviderBaseUrlsSchema = Type.Object(
  {
    production: Type.String({ minLength: 1 }),
    sandbox: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
export type ProviderBaseUrls = Static<typeof ProviderBaseUrlsSchema>;

export const ProviderManifestSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    displayName: Type.String({ minLength: 1 }),
    type: IntegrationTypeSchema,
    bindingMode: Type.Union([CourierBindingModeSchema, Type.Null()]),
    requiredParentProvider: Type.Optional(
      Type.Union([Type.String(), Type.Null()]),
    ),
    inheritsParentCredentials: Type.Optional(Type.Boolean()),
    maxActivePerParent: Type.Optional(
      Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    ),
    defaultBaseUrls: Type.Optional(ProviderBaseUrlsSchema),
    auth: ProviderAuthCapabilitiesSchema,
    capabilities: ProviderCapabilitiesSchema,
    fields: Type.Array(ProviderFieldSchema),
  },
  { additionalProperties: false },
);
export type ProviderManifest = Static<typeof ProviderManifestSchema>;

export const ListProvidersResponseSchema = Type.Object(
  {
    data: Type.Array(ProviderManifestSchema),
  },
  { additionalProperties: false },
);
export type ListProvidersResponse = Static<typeof ListProvidersResponseSchema>;
