export const PERMISSIONS = [
  "orders:read",
  "orders:write",
  "shipments:read",
  "shipments:create",
  "shipments:cancel",
  "integrations:read",
  "integrations:write",
  "api_keys:read",
  "api_keys:write",
  "webhooks:read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export interface AuthContext {
  actorId: string;
  accountId: string;
  actorType: "user" | "api_key";
  role: string;
  scopes: string[];
}

export function hasScope(auth: AuthContext, requiredScope: string): boolean {
  return auth.scopes.includes(requiredScope);
}

export function hasAllScopes(
  auth: AuthContext,
  requiredScopes: readonly string[],
): boolean {
  return requiredScopes.every((scope) => auth.scopes.includes(scope));
}

export function hasAnyScope(
  auth: AuthContext,
  requiredScopes: readonly string[],
): boolean {
  return requiredScopes.some((scope) => auth.scopes.includes(scope));
}
