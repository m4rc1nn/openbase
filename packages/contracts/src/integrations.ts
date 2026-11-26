import { Type, type Static } from "@sinclair/typebox";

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
