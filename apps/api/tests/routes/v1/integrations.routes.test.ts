import { describe, it, expect, vi } from "vitest";
import {
  IntegrationStatus,
  IntegrationType,
  OrderSyncRunStatus,
  OrderSyncTriggerSource,
  type Integration,
  type OrderSyncRun,
} from "@openbase/contracts";
import type { IntegrationsService } from "../../../src/services/integrations.service";
import { NotFoundError } from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const SAMPLE_ID = "550e8400-e29b-41d4-a716-446655440010";
const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const SYNC_RUN_ID = "550e8400-e29b-41d4-a716-446655440099";

function makeOrderSyncRun(overrides: Partial<OrderSyncRun> = {}): OrderSyncRun {
  return {
    id: SYNC_RUN_ID,
    accountId: ACCOUNT_ID,
    integrationId: SAMPLE_ID,
    outboxEventId: "550e8400-e29b-41d4-a716-446655440098",
    workflowId: `sync-orders:${SYNC_RUN_ID}`,
    triggerSource: OrderSyncTriggerSource.MANUAL,
    status: OrderSyncRunStatus.PENDING,
    fetchedCount: 0,
    persistedCount: 0,
    pagesProcessed: 0,
    lastProcessedCursor: null,
    startedAt: null,
    completedAt: null,
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-12-04T20:00:00.000Z",
    updatedAt: "2026-12-04T20:00:00.000Z",
    ...overrides,
  };
}

function makeIntegration(): Integration {
  return {
    id: SAMPLE_ID,
    accountId: ACCOUNT_ID,
    name: "Main Allegro",
    type: IntegrationType.MARKETPLACE,
    provider: "ALLEGRO",
    status: IntegrationStatus.ACTIVE,
    config: { sandbox: false },
    lastSyncAt: null,
    createdAt: "2026-11-26T12:00:00.000Z",
    updatedAt: "2026-11-26T12:00:00.000Z",
  };
}

describe("Integrations /api/v1/integrations routes", () => {
  it("enforces scopes and strips sensitive credential fields via response schema", async () => {
    const ctx = await createJwtTestContext();
    const recordWithExtraSecret = {
      ...makeIntegration(),
      encryptedCredentials: { ciphertext: "abc", iv: "def", tag: "ghi" },
    };

    const service: IntegrationsService = {
      listIntegrations: vi.fn().mockResolvedValue([recordWithExtraSecret]),
      listIntegrationSummaries: vi.fn().mockResolvedValue([
        {
          id: SAMPLE_ID,
          name: "Main Allegro",
          type: IntegrationType.MARKETPLACE,
          provider: "ALLEGRO",
          status: IntegrationStatus.ACTIVE,
        },
      ]),
      getIntegration: vi.fn().mockResolvedValue(recordWithExtraSecret),
      createIntegration: vi.fn().mockResolvedValue(makeIntegration()),
      updateIntegration: vi.fn().mockResolvedValue(makeIntegration()),
      deactivateIntegration: vi.fn().mockResolvedValue(undefined),
      triggerOrderSync: vi.fn().mockResolvedValue(makeOrderSyncRun()),
      listOrderSyncRuns: vi.fn().mockResolvedValue({
        data: [
          makeOrderSyncRun({
            status: OrderSyncRunStatus.COMPLETED,
            fetchedCount: 12,
            persistedCount: 12,
            pagesProcessed: 1,
          }),
        ],
      }),
      getOrderSyncStatus: vi.fn().mockResolvedValue(
        makeOrderSyncRun({
          status: OrderSyncRunStatus.COMPLETED,
          fetchedCount: 12,
          persistedCount: 12,
          pagesProcessed: 1,
        }),
      ),
      listProviders: vi.fn().mockReturnValue([]),
      getProviderOAuthConfig: vi
        .fn()
        .mockReturnValue({ configured: false, defaultRedirectUri: null }),
      startProviderOAuth: vi.fn(),
      exchangeProviderOAuth: vi.fn(),
    };

    const app = await ctx.createApp({ integrations: service });
    const readOnlyToken = await ctx.signUserToken({
      scopes: ["integrations:read"],
    });
    const fullToken = await ctx.signUserToken({
      scopes: ["integrations:read", "integrations:write"],
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data[0].encryptedCredentials).toBeUndefined();

    const forbiddenCreate = await app.inject({
      method: "POST",
      url: "/api/v1/integrations",
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: {
        name: "Main Allegro",
        type: "MARKETPLACE",
        provider: "ALLEGRO",
        credentials: { accessToken: "secret" },
      },
    });
    expect(forbiddenCreate.statusCode).toBe(403);

    const createdRes = await app.inject({
      method: "POST",
      url: "/api/v1/integrations",
      headers: { authorization: `Bearer ${fullToken}` },
      payload: {
        name: "Main Allegro",
        type: "MARKETPLACE",
        provider: "ALLEGRO",
        credentials: { accessToken: "secret" },
      },
    });
    expect(createdRes.statusCode).toBe(201);

    const deactivateRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/integrations/${SAMPLE_ID}`,
      headers: { authorization: `Bearer ${fullToken}` },
    });
    expect(deactivateRes.statusCode).toBe(204);
    expect(service.deactivateIntegration).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: ACCOUNT_ID }),
      SAMPLE_ID,
    );

    const triggerSyncRes = await app.inject({
      method: "POST",
      url: `/api/v1/integrations/${SAMPLE_ID}/sync`,
      headers: { authorization: `Bearer ${fullToken}` },
    });
    expect(triggerSyncRes.statusCode).toBe(202);
    expect(triggerSyncRes.json().id).toBe(SYNC_RUN_ID);
    expect(triggerSyncRes.json().status).toBe("PENDING");

    const listRunsRes = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/${SAMPLE_ID}/sync`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(listRunsRes.statusCode).toBe(200);
    expect(listRunsRes.json().data).toHaveLength(1);

    const statusRes = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/${SAMPLE_ID}/sync/${SYNC_RUN_ID}`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status).toBe("COMPLETED");
    expect(statusRes.json().persistedCount).toBe(12);

    await app.close();
  });

  it("rejects unknown extra fields with 400 and propagates 404 NotFoundError", async () => {
    const ctx = await createJwtTestContext();
    const service: IntegrationsService = {
      listIntegrations: vi.fn(),
      listIntegrationSummaries: vi.fn(),
      getIntegration: vi
        .fn()
        .mockRejectedValue(new NotFoundError("Integration not found")),
      createIntegration: vi.fn(),
      updateIntegration: vi.fn(),
      deactivateIntegration: vi.fn(),
      triggerOrderSync: vi.fn(),
      listOrderSyncRuns: vi.fn(),
      getOrderSyncStatus: vi.fn(),
      listProviders: vi.fn(),
      getProviderOAuthConfig: vi.fn(),
      startProviderOAuth: vi.fn(),
      exchangeProviderOAuth: vi.fn(),
    };
    const app = await ctx.createApp({ integrations: service });
    const token = await ctx.signUserToken({
      scopes: ["integrations:read", "integrations:write"],
    });

    const extraPropRes = await app.inject({
      method: "POST",
      url: "/api/v1/integrations",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: "Test",
        type: "MARKETPLACE",
        provider: "ALLEGRO",
        credentials: { token: "123" },
        unexpectedField: true,
      },
    });
    expect(extraPropRes.statusCode).toBe(400);

    const notFoundRes = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/${SAMPLE_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(notFoundRes.statusCode).toBe(404);
    expect(notFoundRes.json().type).toBe("urn:problem-type:not-found");

    await app.close();
  });

  it("allows warehouse_picker to read lightweight /integrations/summaries without integrations:read while keeping /integrations forbidden", async () => {
    const ctx = await createJwtTestContext();
    const service: IntegrationsService = {
      listIntegrations: vi.fn().mockResolvedValue([makeIntegration()]),
      listIntegrationSummaries: vi.fn().mockResolvedValue([
        {
          id: SAMPLE_ID,
          name: "InPost ShipX",
          type: IntegrationType.COURIER,
          provider: "INPOST",
          status: IntegrationStatus.ACTIVE,
          config: { secretShouldBeStripped: true },
        },
      ]),
      getIntegration: vi.fn(),
      createIntegration: vi.fn(),
      updateIntegration: vi.fn(),
      deactivateIntegration: vi.fn(),
      triggerOrderSync: vi.fn(),
      listOrderSyncRuns: vi.fn(),
      getOrderSyncStatus: vi.fn(),
      listProviders: vi.fn(),
      getProviderOAuthConfig: vi.fn(),
      startProviderOAuth: vi.fn(),
      exchangeProviderOAuth: vi.fn(),
    };
    const app = await ctx.createApp({ integrations: service });
    const pickerToken = await ctx.signUserToken({
      role: "warehouse_picker",
      scopes: [
        "orders:read",
        "orders:write",
        "products:read",
        "inventory:read",
        "shipments:read",
        "shipments:create",
      ],
    });

    const fullListRes = await app.inject({
      method: "GET",
      url: "/api/v1/integrations",
      headers: { authorization: `Bearer ${pickerToken}` },
    });
    expect(fullListRes.statusCode).toBe(403);

    const summariesRes = await app.inject({
      method: "GET",
      url: "/api/v1/integrations/summaries",
      headers: { authorization: `Bearer ${pickerToken}` },
    });
    expect(summariesRes.statusCode).toBe(200);
    expect(summariesRes.json().data).toEqual([
      {
        id: SAMPLE_ID,
        name: "InPost ShipX",
        type: IntegrationType.COURIER,
        provider: "INPOST",
        status: IntegrationStatus.ACTIVE,
      },
    ]);

    await app.close();
  });
});
