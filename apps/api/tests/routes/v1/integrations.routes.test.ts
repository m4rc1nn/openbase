import { describe, it, expect, vi } from "vitest";
import {
  IntegrationStatus,
  IntegrationType,
  type Integration,
} from "@openbase/contracts";
import type { IntegrationsService } from "../../../src/services/integrations.service";
import { NotFoundError } from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const SAMPLE_ID = "550e8400-e29b-41d4-a716-446655440010";
const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";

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
      getIntegration: vi.fn().mockResolvedValue(recordWithExtraSecret),
      createIntegration: vi.fn().mockResolvedValue(makeIntegration()),
      updateIntegration: vi.fn().mockResolvedValue(makeIntegration()),
      deactivateIntegration: vi.fn().mockResolvedValue(undefined),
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

    await app.close();
  });

  it("rejects unknown extra fields with 400 and propagates 404 NotFoundError", async () => {
    const ctx = await createJwtTestContext();
    const service: IntegrationsService = {
      listIntegrations: vi.fn(),
      getIntegration: vi
        .fn()
        .mockRejectedValue(new NotFoundError("Integration not found")),
      createIntegration: vi.fn(),
      updateIntegration: vi.fn(),
      deactivateIntegration: vi.fn(),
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
});
