import { Type, type Static } from "@sinclair/typebox";
import { IntegrationSchema } from "./integrations";

export const OAuthConfigResponseSchema = Type.Object(
  {
    configured: Type.Boolean(),
    defaultRedirectUri: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type OAuthConfigResponse = Static<typeof OAuthConfigResponseSchema>;

export const OAuthStartRequestSchema = Type.Object(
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
export type OAuthStartRequest = Static<typeof OAuthStartRequestSchema>;

export const OAuthStartResponseSchema = Type.Object(
  {
    authorizeUrl: Type.String({ minLength: 1 }),
    redirectUri: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type OAuthStartResponse = Static<typeof OAuthStartResponseSchema>;

export const OAuthExchangeRequestSchema = Type.Object(
  {
    code: Type.String({ minLength: 1 }),
    state: Type.String({ minLength: 1 }),
    redirectUri: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
export type OAuthExchangeRequest = Static<typeof OAuthExchangeRequestSchema>;

export const OAuthExchangeResponseSchema = Type.Object(
  {
    integration: IntegrationSchema,
    mode: Type.Union([Type.Literal("created"), Type.Literal("reconnected")]),
  },
  { additionalProperties: false },
);
export type OAuthExchangeResponse = Static<typeof OAuthExchangeResponseSchema>;
