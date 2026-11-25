import { describe, it, expect } from "vitest";
import {
  ROLES,
  PERMISSIONS,
  isRole,
  hasScope,
  hasAllScopes,
  hasAnyScope,
  type AuthContext,
} from "../src/index";

describe("@openbase/authorization", () => {
  it("exposes expected organizational roles and validates role strings", () => {
    expect(ROLES).toEqual(["admin", "manager", "warehouse_picker"]);
    expect(isRole("admin")).toBe(true);
    expect(isRole("warehouse_picker")).toBe(true);
    expect(isRole("superadmin")).toBe(false);
  });

  it("exposes domain permission scopes", () => {
    expect(PERMISSIONS).toContain("orders:read");
    expect(PERMISSIONS).toContain("orders:write");
    expect(PERMISSIONS).toContain("shipments:create");
    expect(PERMISSIONS).toContain("api_keys:write");
  });

  it("evaluates explicit scopes without implicitly granting permissions by role", () => {
    const pickerAuth: AuthContext = {
      actorId: "user-1",
      accountId: "acc-1",
      actorType: "user",
      role: "warehouse_picker",
      scopes: [
        "orders:read",
        "orders:write",
        "shipments:read",
        "shipments:create",
      ],
    };

    expect(hasScope(pickerAuth, "orders:read")).toBe(true);
    expect(hasScope(pickerAuth, "integrations:write")).toBe(false);
    expect(hasAllScopes(pickerAuth, ["orders:read", "shipments:create"])).toBe(
      true,
    );
    expect(hasAllScopes(pickerAuth, ["orders:read", "api_keys:write"])).toBe(
      false,
    );
    expect(hasAnyScope(pickerAuth, ["api_keys:write", "shipments:read"])).toBe(
      true,
    );
    expect(
      hasAnyScope(pickerAuth, ["api_keys:write", "integrations:write"]),
    ).toBe(false);

    const restrictedAdmin: AuthContext = {
      actorId: "admin-1",
      accountId: "acc-1",
      actorType: "user",
      role: "admin",
      scopes: ["orders:read"],
    };

    expect(hasScope(restrictedAdmin, "api_keys:write")).toBe(false);
  });
});
