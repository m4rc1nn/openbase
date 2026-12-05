import { describe, it, expect } from "vitest";
import {
  ROLES,
  PERMISSIONS,
  ROLE_SCOPE_PRESETS,
  ROLE_ALLOWED_SCOPES,
  getDisallowedScopesForRole,
  isRole,
  isPermission,
  parsePermissions,
  hasScope,
  hasAllScopes,
  hasAnyScope,
  type AuthContext,
} from "../src/index";

describe("@openbase/authorization", () => {
  it("validates roles and permissions with type guards", () => {
    expect(ROLES).toEqual(["admin", "manager", "warehouse_picker"]);
    expect(isRole("admin")).toBe(true);
    expect(isRole("superadmin")).toBe(false);
    expect(isRole(123)).toBe(false);

    expect(PERMISSIONS).toContain("orders:read");
    expect(isPermission("orders:read")).toBe(true);
    expect(isPermission("orders:destroy")).toBe(false);
    expect(parsePermissions(["orders:read", "shipments:create"])).toEqual([
      "orders:read",
      "shipments:create",
    ]);
    expect(parsePermissions(["orders:read", "unknown:scope"])).toBeUndefined();
  });

  it("evaluates scope helpers against typed AuthContext", () => {
    const auth: AuthContext = {
      actorId: "user-1",
      accountId: "acc-1",
      actorType: "user",
      role: "warehouse_picker",
      scopes: ["orders:read", "orders:write", "shipments:create"],
    };

    expect(hasScope(auth, "orders:read")).toBe(true);
    expect(hasScope(auth, "integrations:write")).toBe(false);
    expect(hasAllScopes(auth, ["orders:read", "shipments:create"])).toBe(true);
    expect(hasAllScopes(auth, ["orders:read", "integrations:write"])).toBe(
      false,
    );
    expect(hasAnyScope(auth, ["integrations:write", "orders:write"])).toBe(
      true,
    );
    expect(hasAnyScope(auth, ["integrations:write", "integrations:read"])).toBe(
      false,
    );
  });

  it("enforces role scope presets and boundaries", () => {
    expect(ROLE_SCOPE_PRESETS.admin).toEqual([...PERMISSIONS]);
    expect(ROLE_ALLOWED_SCOPES.warehouse_picker.has("orders:read")).toBe(true);
    expect(ROLE_ALLOWED_SCOPES.warehouse_picker.has("integrations:write")).toBe(
      false,
    );
    expect(
      getDisallowedScopesForRole("warehouse_picker", [
        "orders:read",
        "webhooks:read",
        "integrations:write",
      ]),
    ).toEqual(["webhooks:read", "integrations:write"]);
    expect(
      getDisallowedScopesForRole("admin", [
        "integrations:write",
        "orders:read",
        "users:read",
        "users:write",
      ]),
    ).toEqual([]);
    expect(ROLE_ALLOWED_SCOPES.manager.has("users:read")).toBe(false);
    expect(ROLE_ALLOWED_SCOPES.manager.has("users:write")).toBe(false);
    expect(ROLE_ALLOWED_SCOPES.warehouse_picker.has("users:read")).toBe(false);
  });
});
