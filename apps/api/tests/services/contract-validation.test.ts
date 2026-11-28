import { describe, expect, it, vi } from "vitest";
import { PERMISSIONS, type AuthContext } from "@openbase/authorization";
import { IntegrationType, PROBLEM_TYPES } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import {
  ForbiddenError,
  UnprocessableEntityError,
} from "../../src/lib/errors/domain-errors";
import { createDrizzleApiKeysService } from "../../src/services/api-keys.service";
import { createDrizzleIntegrationsService } from "../../src/services/integrations.service";

const ADMIN_USER_AUTH: AuthContext = {
  actorId: "01900000-0000-7000-8000-000000000001",
  accountId: "01900000-0000-7000-8000-000000000010",
  actorType: "user",
  role: "admin",
  scopes: [...PERMISSIONS],
};

const MACHINE_KEY_AUTH: AuthContext = {
  actorId: "01900000-0000-7000-8000-000000000002",
  accountId: "01900000-0000-7000-8000-000000000010",
  actorType: "api_key",
  role: "admin",
  scopes: [...PERMISSIONS],
};

const MOCK_DB = {
  transaction: vi.fn(),
  select: vi.fn(),
} as unknown as DbClient;

const TEST_VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

describe("API service contract boundary validation", () => {
  it("rejects mismatched provider/type and invalid credentials in createIntegration", async () => {
    const service = createDrizzleIntegrationsService(MOCK_DB, () => TEST_VAULT);

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Misconfigured Allegro",
        type: IntegrationType.COURIER,
        provider: "ALLEGRO",
        credentials: { accessToken: "tok-1" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Invalid Allegro Creds",
        type: IntegrationType.MARKETPLACE,
        provider: "ALLEGRO",
        credentials: { clientId: "legacy-only" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Invalid InPost Creds",
        type: IntegrationType.COURIER,
        provider: "INPOST",
        credentials: { token: "tok-only" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);
  });

  it("returns USER_IDENTITY_REQUIRED for machine actors and enforces role scope ceilings on createApiKey", async () => {
    const service = createDrizzleApiKeysService(MOCK_DB);

    let caughtMachineErr: unknown;
    try {
      await service.listApiKeys(MACHINE_KEY_AUTH);
    } catch (err) {
      caughtMachineErr = err;
    }

    expect(caughtMachineErr).toBeInstanceOf(ForbiddenError);
    if (caughtMachineErr instanceof ForbiddenError) {
      expect(caughtMachineErr.type).toBe(PROBLEM_TYPES.USER_IDENTITY_REQUIRED);
      expect(caughtMachineErr.statusCode).toBe(403);
    }

    await expect(
      service.createApiKey(ADMIN_USER_AUTH, {
        name: "Over-scoped Picker Key",
        role: "warehouse_picker",
        scopes: ["orders:read", "api_keys:write"],
      }),
    ).rejects.toThrow(UnprocessableEntityError);
  });
});
