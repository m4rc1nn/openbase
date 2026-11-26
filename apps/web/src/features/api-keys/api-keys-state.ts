import {
  PERMISSIONS,
  ROLES,
  type Permission,
  type Role,
} from "@openbase/authorization";
import type { ApiKeySummary, CreateApiKeyRequest } from "@openbase/contracts";
import type { StatusTone } from "@/components/openbase/status-badge";
import { isApiProblemError } from "@/lib/api/errors";

export type ApiKeyLifecycleStatus = "active" | "revoked" | "expired";

export type ApiKeysErrorClassification =
  "none" | "machine_identity_forbidden" | "permission_denied" | "error";

export const ROLE_SCOPE_PRESETS: Record<Role, readonly Permission[]> = {
  admin: [...PERMISSIONS],
  manager: [
    "orders:read",
    "orders:write",
    "shipments:read",
    "shipments:create",
    "shipments:cancel",
    "integrations:read",
    "integrations:write",
    "webhooks:read",
  ],
  warehouse_picker: [
    "orders:read",
    "orders:write",
    "shipments:read",
    "shipments:create",
  ],
};

const ROLE_ALLOWED_SCOPES: Record<Role, ReadonlySet<Permission>> = {
  admin: new Set(ROLE_SCOPE_PRESETS.admin),
  manager: new Set(ROLE_SCOPE_PRESETS.manager),
  warehouse_picker: new Set(ROLE_SCOPE_PRESETS.warehouse_picker),
};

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

export function getDisallowedScopesForRole(
  role: Role,
  scopes: readonly Permission[],
): Permission[] {
  const allowed = ROLE_ALLOWED_SCOPES[role];
  return scopes.filter((scope) => !allowed.has(scope));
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
