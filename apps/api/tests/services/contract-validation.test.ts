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
import {
  assertSafeIntegrationBaseUrl,
  createDrizzleIntegrationsService,
} from "../../src/services/integrations.service";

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

  it("enforces SSRF and protocol boundaries on credentials.baseUrl", () => {
    expect(() =>
      assertSafeIntegrationBaseUrl("https://api.allegro.pl", true),
    ).not.toThrow();
    expect(() =>
      assertSafeIntegrationBaseUrl("http://localhost:4010", false),
    ).not.toThrow();

    expect(() =>
      assertSafeIntegrationBaseUrl("http://api.allegro.pl", true),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("https://127.0.0.1/internal", true),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl(
        "https://169.254.169.254/latest/meta-data",
        true,
      ),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("https://localhost:8443", true),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("https://user:pass@api.allegro.pl", false),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("file:///etc/passwd", false),
    ).toThrow(UnprocessableEntityError);
  });

  it("merges existing integration config keys on partial updateIntegration", async () => {
    let capturedSetPayload: Record<string, unknown> | undefined;
    const now = new Date();
    const fakeTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "01900000-0000-7000-8000-000000000099",
                provider: "INPOST",
                config: {
                  sandbox: false,
                  senderAddress: {
                    name: "Warehouse A",
                    street: "Testowa",
                    buildingNumber: "5",
                    postalCode: "00-001",
                    city: "Warszawa",
                    countryCode: "PL",
                  },
                },
              },
            ]),
          }),
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
          capturedSetPayload = payload;
          return {
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: "01900000-0000-7000-8000-000000000099",
                  accountId: ADMIN_USER_AUTH.accountId,
                  name: "InPost Main",
                  type: "COURIER",
                  provider: "INPOST",
                  status: "ACTIVE",
                  config: payload["config"],
                  lastSyncAt: null,
                  createdAt: now,
                  updatedAt: now,
                },
              ]),
            }),
          };
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue(undefined),
      }),
    };

    const db = {
      transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
        fn(fakeTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT);
    const updated = await service.updateIntegration(
      ADMIN_USER_AUTH,
      "01900000-0000-7000-8000-000000000099",
      { config: { sandbox: true } },
    );

    expect(capturedSetPayload?.["config"]).toEqual({
      sandbox: true,
      senderAddress: {
        name: "Warehouse A",
        street: "Testowa",
        buildingNumber: "5",
        postalCode: "00-001",
        city: "Warszawa",
        countryCode: "PL",
      },
    });
    expect(updated.config).toEqual(capturedSetPayload?.["config"]);
  });

  it("returns existing inflight outbox event idempotently in triggerOrderSync", async () => {
    const selectMock = vi
      .fn()
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "01900000-0000-7000-8000-000000000077",
                type: "MARKETPLACE",
                status: "ACTIVE",
                provider: "ALLEGRO",
              },
            ]),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "01900000-0000-7000-8000-000000000555",
              },
            ]),
          }),
        }),
      });

    const insertMock = vi.fn();
    const fakeTx = {
      select: selectMock,
      insert: insertMock,
    };

    const db = {
      transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
        fn(fakeTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT);
    const result = await service.triggerOrderSync(
      ADMIN_USER_AUTH,
      "01900000-0000-7000-8000-000000000077",
    );

    expect(result).toEqual({
      outboxEventId: "01900000-0000-7000-8000-000000000555",
      integrationId: "01900000-0000-7000-8000-000000000077",
      status: "PENDING",
    });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("enforces SSRF and protocol boundaries on credentials.baseUrl", () => {
    expect(() =>
      assertSafeIntegrationBaseUrl("https://api.allegro.pl", true),
    ).not.toThrow();
    expect(() =>
      assertSafeIntegrationBaseUrl("http://localhost:4010", false),
    ).not.toThrow();

    expect(() =>
      assertSafeIntegrationBaseUrl("http://api.allegro.pl", true),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("https://127.0.0.1/internal", true),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl(
        "https://169.254.169.254/latest/meta-data",
        true,
      ),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("https://localhost:8443", true),
    ).toThrow(UnprocessableEntityError);
    expect(() =>
      assertSafeIntegrationBaseUrl("https://user:pass@api.allegro.pl", false),
    ).toThrow(UnprocessableEntityError);
    expect(() => assertSafeIntegrationBaseUrl("file:///etc/passwd", false)).toThrow(
      UnprocessableEntityError,
    );
  });

  it("merges existing integration config keys on partial updateIntegration", async () => {
    let capturedSetPayload: Record<string, unknown> | undefined;
    const now = new Date();
    const fakeTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "01900000-0000-7000-8000-000000000099",
                provider: "INPOST",
                config: {
                  sandbox: false,
                  senderAddress: {
                    name: "Warehouse A",
                    street: "Testowa",
                    buildingNumber: "5",
                    postalCode: "00-001",
                    city: "Warszawa",
                    countryCode: "PL",
                  },
                },
              },
            ]),
          }),
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
          capturedSetPayload = payload;
          return {
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: "01900000-0000-7000-8000-000000000099",
                  accountId: ADMIN_USER_AUTH.accountId,
                  name: "InPost Main",
                  type: "COURIER",
                  provider: "INPOST",
                  status: "ACTIVE",
                  config: payload["config"],
                  lastSyncAt: null,
                  createdAt: now,
                  updatedAt: now,
                },
              ]),
            }),
          };
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue(undefined),
      }),
    };

    const db = {
      transaction: vi.fn(
        async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT);
    const updated = await service.updateIntegration(
      ADMIN_USER_AUTH,
      "01900000-0000-7000-8000-000000000099",
      { config: { sandbox: true } },
    );

    expect(capturedSetPayload?.["config"]).toEqual({
      sandbox: true,
      senderAddress: {
        name: "Warehouse A",
        street: "Testowa",
        buildingNumber: "5",
        postalCode: "00-001",
        city: "Warszawa",
        countryCode: "PL",
      },
    });
    expect(updated.config).toEqual(capturedSetPayload?.["config"]);
  });

  it("returns existing inflight outbox event idempotently in triggerOrderSync", async () => {
    const selectMock = vi
      .fn()
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "01900000-0000-7000-8000-000000000077",
                type: "MARKETPLACE",
                status: "ACTIVE",
                provider: "ALLEGRO",
              },
            ]),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "01900000-0000-7000-8000-000000000555",
              },
            ]),
          }),
        }),
      });

    const insertMock = vi.fn();
    const fakeTx = {
      select: selectMock,
      insert: insertMock,
    };

    const db = {
      transaction: vi.fn(
        async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT);
    const result = await service.triggerOrderSync(
      ADMIN_USER_AUTH,
      "01900000-0000-7000-8000-000000000077",
    );

    expect(result).toEqual({
      outboxEventId: "01900000-0000-7000-8000-000000000555",
      integrationId: "01900000-0000-7000-8000-000000000077",
      status: "PENDING",
    });
    expect(insertMock).not.toHaveBeenCalled();
  });
});
