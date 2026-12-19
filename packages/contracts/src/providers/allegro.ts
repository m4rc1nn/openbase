import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import {
  IntegrationSchema,
  type CredentialValidationIssue,
  type CredentialValidationResult,
} from "../integrations";
import { AddressSchema } from "../orders";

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

export const WzaDeliveryProposalsQuerySchema = Type.Object(
  {
    courierIntegrationId: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
export type WzaDeliveryProposalsQuery = Static<
  typeof WzaDeliveryProposalsQuerySchema
>;

export const WzaMoneyAmountSchema = Type.Object(
  {
    amount: Type.String(),
    currency: Type.String(),
  },
  { additionalProperties: false },
);
export type WzaMoneyAmount = Static<typeof WzaMoneyAmountSchema>;

export const WzaDeliveryOptionSchema = Type.Object(
  {
    deliveryMethodId: Type.Union([Type.String(), Type.Null()]),
    credentialsId: Type.Union([Type.String(), Type.Null()]),
    name: Type.Union([Type.String(), Type.Null()]),
    carrierId: Type.Union([Type.String(), Type.Null()]),
    owner: Type.Union([Type.String(), Type.Null()]),
    packageTypes: Type.Array(Type.String()),
    additionalServices: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.Union([Type.String(), Type.Null()]),
          description: Type.Union([Type.String(), Type.Null()]),
        },
        { additionalProperties: false },
      ),
    ),
    additionalProperties: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.Union([Type.String(), Type.Null()]),
          description: Type.Union([Type.String(), Type.Null()]),
          required: Type.Boolean(),
          options: Type.Array(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
    cashOnDeliveryLimit: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
    forceRequireIban: Type.Boolean(),
    insuranceLimit: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type WzaDeliveryOption = Static<typeof WzaDeliveryOptionSchema>;

export const WzaDeliveryProposalsResponseSchema = Type.Object(
  {
    orderId: Type.String({ format: "uuid" }),
    wzaIntegrationId: Type.String({ format: "uuid" }),
    linkedMarketplaceIntegrationId: Type.String({ format: "uuid" }),
    supportsMultiPackage: Type.Boolean(),
    suggestedInput: Type.Object(
      {
        deliveryMethodId: Type.Union([Type.String(), Type.Null()]),
        credentialsId: Type.Union([Type.String(), Type.Null()]),
        cashOnDelivery: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
        insurance: Type.Union([WzaMoneyAmountSchema, Type.Null()]),
        additionalServices: Type.Array(Type.String()),
        additionalProperties: Type.Record(Type.String(), Type.String()),
      },
      { additionalProperties: false },
    ),
    deliveryOptions: Type.Array(WzaDeliveryOptionSchema),
  },
  { additionalProperties: false },
);
export type WzaDeliveryProposalsResponse = Static<
  typeof WzaDeliveryProposalsResponseSchema
>;

export const WzaProtocolRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type WzaProtocolRequest = Static<typeof WzaProtocolRequestSchema>;

export const WzaPickupTimeSchema = Type.Object(
  {
    date: Type.String({ minLength: 1 }),
    minTime: Type.Optional(Type.String()),
    maxTime: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type WzaPickupTime = Static<typeof WzaPickupTimeSchema>;

export const WzaPickupProposalsRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    address: Type.Optional(AddressSchema),
    readyDate: Type.Optional(Type.String({ minLength: 10, maxLength: 10 })),
  },
  { additionalProperties: false },
);
export type WzaPickupProposalsRequest = Static<
  typeof WzaPickupProposalsRequestSchema
>;

export const WzaPickupProposalsResponseSchema = Type.Object(
  {
    pickupTimes: Type.Array(WzaPickupTimeSchema),
    address: AddressSchema,
    carrierId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type WzaPickupProposalsResponse = Static<
  typeof WzaPickupProposalsResponseSchema
>;

export const WzaCreatePickupRequestSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    address: Type.Optional(AddressSchema),
    pickupTime: WzaPickupTimeSchema,
  },
  { additionalProperties: false },
);
export type WzaCreatePickupRequest = Static<
  typeof WzaCreatePickupRequestSchema
>;

export const WzaCreatePickupResponseSchema = Type.Object(
  {
    commandId: Type.String(),
    pickupId: Type.Union([Type.String(), Type.Null()]),
    status: Type.Union([
      Type.Literal("IN_PROGRESS"),
      Type.Literal("SUCCESS"),
      Type.Literal("ERROR"),
    ]),
    pickupTime: WzaPickupTimeSchema,
    address: AddressSchema,
  },
  { additionalProperties: false },
);
export type WzaCreatePickupResponse = Static<
  typeof WzaCreatePickupResponseSchema
>;
