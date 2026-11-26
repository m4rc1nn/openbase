import { Type, type Static } from "@sinclair/typebox";
import { PERMISSIONS, ROLES } from "@openbase/authorization";

export const RoleSchema = Type.Union(ROLES.map((role) => Type.Literal(role)));

export const PermissionSchema = Type.Union(
  PERMISSIONS.map((permission) => Type.Literal(permission)),
);

export const CreateApiKeyRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    role: RoleSchema,
    scopes: Type.Array(PermissionSchema, { minItems: 1, uniqueItems: true }),
    expiresAt: Type.Optional(Type.String({ format: "date-time" })),
  },
  { additionalProperties: false },
);
export type CreateApiKeyRequest = Static<typeof CreateApiKeyRequestSchema>;

export const ApiKeySummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    name: Type.String(),
    keyPrefix: Type.String(),
    role: RoleSchema,
    scopes: Type.Array(PermissionSchema),
    createdBy: Type.Union([Type.String(), Type.Null()]),
    expiresAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    revokedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    lastUsedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type ApiKeySummary = Static<typeof ApiKeySummarySchema>;

export const CreateApiKeyResponseSchema = Type.Object(
  {
    apiKey: ApiKeySummarySchema,
    plaintextKey: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type CreateApiKeyResponse = Static<typeof CreateApiKeyResponseSchema>;

export const ListApiKeysResponseSchema = Type.Object(
  {
    data: Type.Array(ApiKeySummarySchema),
  },
  { additionalProperties: false },
);
export type ListApiKeysResponse = Static<typeof ListApiKeysResponseSchema>;
