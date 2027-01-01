import { describe, expect, it, vi } from "vitest";
import { PERMISSIONS, type AuthContext } from "@openbase/authorization";
import { IntegrationType } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { registerAllegroPlugins } from "@openbase/integration-allegro";
import { registerErliPlugins } from "@openbase/integration-erli";
import { registerInPostPlugins } from "@openbase/integration-inpost";
import { IntegrationRegistry } from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import { UnprocessableEntityError } from "../../src/lib/errors/domain-errors";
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

const MOCK_DB = {
  transaction: vi.fn(),
  select: vi.fn(),
} as unknown as DbClient;

const TEST_VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

describe("API service contract boundary validation", () => {
  it("rejects mismatched provider/type and invalid credentials in createIntegration", async () => {
    const registry = new IntegrationRegistry();
    registerAllegroPlugins(registry);
    registerErliPlugins(registry);
    registerInPostPlugins(registry);
    const service = createDrizzleIntegrationsService(
      MOCK_DB,
      () => TEST_VAULT,
      {
        registry,
      },
    );

    expect(service.listProviders().map((p) => p.id)).toContain("ERLI");
    expect(service.listProviders().map((p) => p.id)).toContain("ERLI_SHIPPING");

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Misconfigured Erli Shipping",
        type: IntegrationType.MARKETPLACE,
        provider: "ERLI_SHIPPING",
        credentials: { mode: "LINKED_MARKETPLACE" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Invalid Erli Shipping Creds",
        type: IntegrationType.COURIER,
        provider: "ERLI_SHIPPING",
        credentials: { apiKey: "should-be-linked" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Misconfigured Erli",
        type: IntegrationType.COURIER,
        provider: "ERLI",
        credentials: { apiKey: "erli-key" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);

    await expect(
      service.createIntegration(ADMIN_USER_AUTH, {
        name: "Invalid Erli Creds",
        type: IntegrationType.MARKETPLACE,
        provider: "ERLI",
        credentials: { webhookSecret: "only-secret" },
      }),
    ).rejects.toThrow(UnprocessableEntityError);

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

  it("returns existing active order_sync_run idempotently in triggerOrderSync", async () => {
    const now = new Date("2026-12-04T20:00:00.000Z");
    const activeRunRow = {
      id: "01900000-0000-7000-8000-000000000555",
      accountId: ADMIN_USER_AUTH.accountId,
      integrationId: "01900000-0000-7000-8000-000000000077",
      outboxEventId: "01900000-0000-7000-8000-000000000556",
      workflowId: "sync-orders:01900000-0000-7000-8000-000000000555",
      triggerSource: "MANUAL",
      status: "PENDING",
      fetchedCount: 0,
      persistedCount: 0,
      pagesProcessed: 0,
      lastProcessedCursor: null,
      startedAt: null,
      completedAt: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    const dbSelectMock = vi
      .fn()
      // 1. Verify integration exists and is ACTIVE MARKETPLACE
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
      // 2. reconcileActiveOrderSyncRuns: select active runs
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([activeRunRow]),
        }),
      })
      // 3. reconcileActiveOrderSyncRuns: select linked outbox event (still PENDING)
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: activeRunRow.outboxEventId,
                status: "PENDING",
                lastError: null,
              },
            ]),
          }),
        }),
      });

    const txSelectMock = vi.fn().mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([activeRunRow]),
          }),
        }),
      }),
    });

    const insertMock = vi.fn();
    const updateMock = vi.fn();
    const fakeTx = {
      select: txSelectMock,
      insert: insertMock,
      update: updateMock,
    };

    const db = {
      select: dbSelectMock,
      update: updateMock,
      transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
        fn(fakeTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT);
    const result = await service.triggerOrderSync(
      ADMIN_USER_AUTH,
      "01900000-0000-7000-8000-000000000077",
    );

    expect(result.id).toBe(activeRunRow.id);
    expect(result.outboxEventId).toBe(activeRunRow.outboxEventId);
    expect(result.integrationId).toBe("01900000-0000-7000-8000-000000000077");
    expect(result.status).toBe("PENDING");
    expect(insertMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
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

  it("returns existing active order_sync_run idempotently in triggerOrderSync", async () => {
    const now = new Date("2026-12-04T20:00:00.000Z");
    const activeRunRow = {
      id: "01900000-0000-7000-8000-000000000555",
      accountId: ADMIN_USER_AUTH.accountId,
      integrationId: "01900000-0000-7000-8000-000000000077",
      outboxEventId: "01900000-0000-7000-8000-000000000556",
      workflowId: "sync-orders:01900000-0000-7000-8000-000000000555",
      triggerSource: "MANUAL",
      status: "PENDING",
      fetchedCount: 0,
      persistedCount: 0,
      pagesProcessed: 0,
      lastProcessedCursor: null,
      startedAt: null,
      completedAt: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    const dbSelectMock = vi
      .fn()
      // 1. Verify integration exists and is ACTIVE MARKETPLACE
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
      // 2. reconcileActiveOrderSyncRuns: select active runs
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([activeRunRow]),
        }),
      })
      // 3. reconcileActiveOrderSyncRuns: select linked outbox event (still PENDING)
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: activeRunRow.outboxEventId,
                status: "PENDING",
                lastError: null,
              },
            ]),
          }),
        }),
      });

    const txSelectMock = vi.fn().mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([activeRunRow]),
          }),
        }),
      }),
    });

    const insertMock = vi.fn();
    const updateMock = vi.fn();
    const fakeTx = {
      select: txSelectMock,
      insert: insertMock,
      update: updateMock,
    };

    const db = {
      select: dbSelectMock,
      update: updateMock,
      transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
        fn(fakeTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT);
    const result = await service.triggerOrderSync(
      ADMIN_USER_AUTH,
      "01900000-0000-7000-8000-000000000077",
    );

    expect(result.id).toBe(activeRunRow.id);
    expect(result.outboxEventId).toBe(activeRunRow.outboxEventId);
    expect(result.integrationId).toBe("01900000-0000-7000-8000-000000000077");
    expect(result.status).toBe("PENDING");
    expect(insertMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("reconciles PENDING run against FAILED outbox event and RUNNING run against terminated Temporal workflow", async () => {
    const now = new Date("2026-12-04T20:05:00.000Z");
    const integrationId = "01900000-0000-7000-8000-000000000077";
    const runId = "01900000-0000-7000-8000-000000000777";
    const runningRow = {
      id: runId,
      accountId: ADMIN_USER_AUTH.accountId,
      integrationId,
      outboxEventId: "01900000-0000-7000-8000-000000000778",
      workflowId: `sync-orders:${runId}`,
      triggerSource: "MANUAL",
      status: "RUNNING",
      fetchedCount: 100,
      persistedCount: 100,
      pagesProcessed: 1,
      lastProcessedCursor: "100",
      startedAt: now,
      completedAt: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    let updatedValues: Record<string, unknown> | undefined;
    const dbSelectMock = vi
      .fn()
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ id: integrationId }]),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([runningRow]),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                ...runningRow,
                status: "FAILED",
                errorCode: "WORKFLOW_TERMINATED",
                errorMessage:
                  "Order synchronization workflow was terminated unexpectedly.",
                completedAt: now,
              },
            ]),
          }),
        }),
      });

    const dbUpdateMock = vi.fn().mockReturnValue({
      set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
        updatedValues = vals;
        return {
          where: vi.fn().mockResolvedValue(undefined),
        };
      }),
    });

    const db = {
      select: dbSelectMock,
      update: dbUpdateMock,
    } as unknown as DbClient;

    const temporalInspector = {
      describeWorkflow: vi.fn().mockResolvedValue({
        kind: "FAILED" as const,
        errorCode: "WORKFLOW_TERMINATED",
        errorMessage:
          "Order synchronization workflow was terminated unexpectedly.",
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const service = createDrizzleIntegrationsService(db, () => TEST_VAULT, {
      temporalInspector,
    });
    const status = await service.getOrderSyncStatus(
      ADMIN_USER_AUTH,
      integrationId,
      runId,
    );

    expect(temporalInspector.describeWorkflow).toHaveBeenCalledWith(
      `sync-orders:${runId}`,
    );
    expect(updatedValues?.["status"]).toBe("FAILED");
    expect(updatedValues?.["errorCode"]).toBe("WORKFLOW_TERMINATED");
    expect(status.status).toBe("FAILED");
    expect(status.errorCode).toBe("WORKFLOW_TERMINATED");
  });
});
