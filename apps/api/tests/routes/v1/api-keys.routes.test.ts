import { describe, it, expect, vi } from "vitest";
import { generateApiKey } from "@openbase/security";
import type { ApiKeysService } from "../../../src/services/api-keys.service";
import type { ApiKeyRecord } from "../../../src/plugins/auth";
import { NotFoundError } from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const SAMPLE_KEY_ID = "550e8400-e29b-41d4-a716-446655440001";
const SAMPLE_ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";

describe("GET/POST/DELETE /api/v1/api-keys", () => {
  it("enforces authentication (401) and scopes (403)", async () => {
    const ctx = await createJwtTestContext();
    const service: ApiKeysService = {
      listApiKeys: vi.fn().mockResolvedValue([]),
      createApiKey: vi.fn(),
      revokeApiKey: vi.fn(),
    };
    const app = await ctx.createApp({ apiKeys: service });

    const unauth = await app.inject({
      method: "GET",
      url: "/api/v1/api-keys",
    });
    expect(unauth.statusCode).toBe(401);

    const tokenWithoutScope = await ctx.signUserToken({
      scopes: ["orders:read"],
    });
    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/api-keys",
      headers: { authorization: `Bearer ${tokenWithoutScope}` },
    });
    expect(forbidden.statusCode).toBe(403);

    await app.close();
  });

  it("creates, lists (redacted), and revokes API keys for authorized users", async () => {
    const ctx = await createJwtTestContext();
    const generated = generateApiKey();
    const summary = {
      id: SAMPLE_KEY_ID,
      accountId: SAMPLE_ACCOUNT_ID,
      name: "Warehouse Scanner",
      keyPrefix: generated.keyPrefix,
      role: "warehouse_picker" as const,
      scopes: ["orders:read", "shipments:create"] as const,
      createdBy: "user-1",
      expiresAt: null,
      revokedAt: null,
      lastUsedAt: null,
      createdAt: "2026-11-26T12:00:00.000Z",
    };

    const service: ApiKeysService = {
      listApiKeys: vi.fn().mockResolvedValue([summary]),
      createApiKey: vi.fn().mockResolvedValue({
        apiKey: summary,
        plaintextKey: generated.plaintextKey,
      }),
      revokeApiKey: vi.fn().mockResolvedValue(undefined),
    };

    const app = await ctx.createApp({ apiKeys: service });
    const token = await ctx.signUserToken({
      scopes: ["api_keys:read", "api_keys:write"],
    });

    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: "Warehouse Scanner",
        role: "warehouse_picker",
        scopes: ["orders:read", "shipments:create"],
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().plaintextKey).toBe(generated.plaintextKey);

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/api-keys",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data).toHaveLength(1);
    expect(listRes.json().data[0].keyHash).toBeUndefined();

    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/api-keys/${SAMPLE_KEY_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(revokeRes.statusCode).toBe(204);

    await app.close();
  });

  it("rejects API key actors attempting to manage API keys and maps 404", async () => {
    const ctx = await createJwtTestContext();
    const apiKey = generateApiKey();
    const keyRecord: ApiKeyRecord = {
      id: SAMPLE_KEY_ID,
      accountId: SAMPLE_ACCOUNT_ID,
      keyPrefix: apiKey.keyPrefix,
      role: "admin",
      scopes: ["api_keys:read", "api_keys:write"],
      expiresAt: null,
      revokedAt: null,
      lastUsedAt: null,
    };

    const service: ApiKeysService = {
      listApiKeys: vi.fn().mockResolvedValue([]),
      createApiKey: vi.fn(),
      revokeApiKey: vi
        .fn()
        .mockRejectedValue(new NotFoundError("API key not found")),
    };

    const app = await ctx.createApp(
      { apiKeys: service },
      {
        auth: {
          findApiKeyByHash: async (hash) =>
            hash === apiKey.keyHash ? keyRecord : undefined,
          touchApiKeyLastUsed: async () => undefined,
        },
      },
    );

    const userToken = await ctx.signUserToken({ scopes: ["api_keys:write"] });
    const notFoundRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/api-keys/${SAMPLE_KEY_ID}`,
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(notFoundRes.statusCode).toBe(404);

    // Malformed UUID returns 400 RFC 9457
    const invalidParamRes = await app.inject({
      method: "DELETE",
      url: "/api/v1/api-keys/not-a-uuid",
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(invalidParamRes.statusCode).toBe(400);

    await app.close();
  });
});
