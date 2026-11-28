import {
  getDisallowedScopesForRole,
  ROLE_SCOPE_PRESETS,
  ROLES,
  type Permission,
  type Role,
} from "@openbase/authorization";
import {
  PROBLEM_TYPES,
  type ApiKeySummary,
  type CreateApiKeyRequest,
} from "@openbase/contracts";
import type { StatusTone } from "@/components/openbase/status-badge";
import { isApiProblemError } from "@/lib/api/errors";

export type ApiKeyLifecycleStatus = "active" | "revoked" | "expired";

export type ApiKeysErrorClassification =
  "none" | "machine_identity_forbidden" | "permission_denied" | "error";

export function resolveApiKeyStatus(
  apiKey: Pick<ApiKeySummary, "revokedAt" | "expiresAt">,
  nowMs: number = Date.now(),
): ApiKeyLifecycleStatus {
  if (apiKey.revokedAt !== null) {
    return "revoked";
  }

  if (apiKey.expiresAt !== null) {
    const expiresTime = new Date(apiKey.expiresAt).getTime();
    if (Number.isFinite(expiresTime) && expiresTime <= nowMs) {
      return "expired";
    }
  }

  return "active";
}

export function mapApiKeyStatusTone(status: ApiKeyLifecycleStatus): StatusTone {
  switch (status) {
    case "active":
      return "success";
    case "revoked":
      return "danger";
    case "expired":
      return "warning";
  }
}

export type ApiKeyFieldKey = "name" | "role" | "scopes" | "expiresAt";

export type ApiKeyValidationCode =
  | "nameRequired"
  | "scopesRequired"
  | "disallowedScopesForRole"
  | "invalidExpiration"
  | "pastExpiration";

export type ApiKeyFieldErrors = Partial<
  Record<ApiKeyFieldKey, ApiKeyValidationCode>
>;

export interface CreateApiKeyFormValues {
  readonly name: string;
  readonly role: Role;
  readonly scopes: readonly Permission[];
  readonly expiresAtInput: string;
}

export function createInitialApiKeyFormValues(): CreateApiKeyFormValues {
  const defaultRole: Role = ROLES[1] ?? "manager";
  return {
    name: "",
    role: defaultRole,
    scopes: [...ROLE_SCOPE_PRESETS[defaultRole]],
    expiresAtInput: "",
  };
}

export function validateCreateApiKeyForm(
  values: CreateApiKeyFormValues,
  nowMs: number = Date.now(),
):
  | {
      readonly valid: true;
      readonly payload: CreateApiKeyRequest;
    }
  | {
      readonly valid: false;
      readonly errors: ApiKeyFieldErrors;
      readonly disallowedScopes: readonly Permission[];
    } {
  let errors: ApiKeyFieldErrors = {};
  const trimmedName = values.name.trim();
  if (trimmedName.length === 0) {
    errors = { ...errors, name: "nameRequired" };
  }

  const disallowedScopes = getDisallowedScopesForRole(
    values.role,
    values.scopes,
  );
  if (values.scopes.length === 0) {
    errors = { ...errors, scopes: "scopesRequired" };
  } else if (disallowedScopes.length > 0) {
    errors = { ...errors, scopes: "disallowedScopesForRole" };
  }

  let parsedExpiresAtIso: string | undefined;
  const trimmedExpiresAt = values.expiresAtInput.trim();
  if (trimmedExpiresAt.length > 0) {
    const parsedDate = new Date(trimmedExpiresAt);
    if (Number.isNaN(parsedDate.getTime())) {
      errors = { ...errors, expiresAt: "invalidExpiration" };
    } else if (parsedDate.getTime() <= nowMs) {
      errors = { ...errors, expiresAt: "pastExpiration" };
    } else {
      parsedExpiresAtIso = parsedDate.toISOString();
    }
  }

  if (Object.keys(errors).length > 0) {
    return {
      valid: false,
      errors,
      disallowedScopes,
    };
  }

  return {
    valid: true,
    payload: {
      name: trimmedName,
      role: values.role,
      scopes: [...values.scopes],
      ...(parsedExpiresAtIso ? { expiresAt: parsedExpiresAtIso } : {}),
    },
  };
}

export function classifyApiKeysError(
  error: Error | null,
): ApiKeysErrorClassification {
  if (!error) {
    return "none";
  }

  if (isApiProblemError(error) && error.status === 403) {
    if (error.type === PROBLEM_TYPES.USER_IDENTITY_REQUIRED) {
      return "machine_identity_forbidden";
    }
    const text = `${error.title} ${error.detail ?? ""}`.toLowerCase();
    const isMachineActorGuard =
      text.includes("only authenticated user identities") ||
      text.includes("user identit") ||
      text.includes("actortype") ||
      text.includes("actor_type");

    return isMachineActorGuard
      ? "machine_identity_forbidden"
      : "permission_denied";
  }

  return "error";
}
