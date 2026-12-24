import type { Role } from "./roles";

export const PERMISSIONS = [
  "orders:read",
  "orders:write",
  "products:read",
  "products:write",
  "inventory:read",
  "inventory:write",
  "deliveries:receive",
  "shipments:read",
  "shipments:create",
  "shipments:cancel",
  "integrations:read",
  "integrations:write",
  "webhooks:read",
  "analytics:read",
  "users:read",
  "users:write",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const PERMISSION_SET: ReadonlySet<unknown> = new Set(PERMISSIONS);

export function isPermission(value: unknown): value is Permission {
  return PERMISSION_SET.has(value);
}

export function parsePermissions(
  values: readonly unknown[],
): Permission[] | undefined {
  const parsed: Permission[] = [];
  for (const value of values) {
    if (!isPermission(value)) {
      return undefined;
    }
    parsed.push(value);
  }
  return parsed;
}

export const ROLE_SCOPE_PRESETS: Readonly<Record<Role, readonly Permission[]>> =
  {
    admin: [...PERMISSIONS],
    manager: [
      "orders:read",
      "orders:write",
      "products:read",
      "products:write",
      "inventory:read",
      "inventory:write",
      "deliveries:receive",
      "shipments:read",
      "shipments:create",
      "shipments:cancel",
      "integrations:read",
      "integrations:write",
      "webhooks:read",
      "analytics:read",
    ],
    warehouse_picker: [
      "orders:read",
      "orders:write",
      "products:read",
      "inventory:read",
      "deliveries:receive",
      "shipments:read",
      "shipments:create",
    ],
  };

export const ROLE_ALLOWED_SCOPES: Readonly<
  Record<Role, ReadonlySet<Permission>>
> = {
  admin: new Set(ROLE_SCOPE_PRESETS.admin),
  manager: new Set(ROLE_SCOPE_PRESETS.manager),
  warehouse_picker: new Set(ROLE_SCOPE_PRESETS.warehouse_picker),
};

export function getDisallowedScopesForRole(
  role: Role,
  scopes: readonly Permission[],
): Permission[] {
  const allowed = ROLE_ALLOWED_SCOPES[role];
  return scopes.filter((scope) => !allowed.has(scope));
}

export interface AuthContext {
  actorId: string;
  accountId: string;
  actorType: "user" | "api_key";
  role: Role;
  scopes: readonly Permission[];
}

export function hasScope(
  auth: AuthContext,
  requiredScope: Permission,
): boolean {
  return auth.scopes.includes(requiredScope);
}

export function hasAllScopes(
  auth: AuthContext,
  requiredScopes: readonly Permission[],
): boolean {
  return requiredScopes.every((scope) => auth.scopes.includes(scope));
}

export function hasAnyScope(
  auth: AuthContext,
  requiredScopes: readonly Permission[],
): boolean {
  return requiredScopes.some((scope) => auth.scopes.includes(scope));
}
