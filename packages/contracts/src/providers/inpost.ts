import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type {
  CredentialValidationIssue,
  CredentialValidationResult,
} from "../integrations";

export const InPostCredentialsSchema = Type.Object({
  token: Type.String({ minLength: 1 }),
  organizationId: Type.String({ minLength: 1 }),
  webhookSecret: Type.Optional(Type.String({ minLength: 1 })),
  baseUrl: Type.Optional(Type.String({ minLength: 1 })),
});
export type InPostCredentials = Static<typeof InPostCredentialsSchema>;

export type InPostCredentialField =
  "token" | "organizationId" | "webhookSecret" | "baseUrl" | "root";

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
