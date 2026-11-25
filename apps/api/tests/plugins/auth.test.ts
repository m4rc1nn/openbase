import { describe, it, expect, vi } from "vitest";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { generateApiKey } from "@openbase/security";
import { buildApp } from "../../src/app";
import { loadEnv } from "../../src/config/env";
import type { ApiKeyRecord } from "../../src/plugins/auth";

describe("Authentication & Authorization Plugin", () => {
  it("rejects requests without credentials using RFC 9457 401 response", async () => {
    const app = await buildApp({ env: loadEnv({ NODE_ENV: "test" }) });
    app.get(
      "/protected",
      { onRequest: [app.authenticate] },
      async (request) => ({ auth: request.auth }),
    );

    const response = await app.inject({ method: "GET", url: "/protected" });
    expect(response.statusCode).toBe(401);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    const body = response.json();
    expect(body.type).toBe("urn:problem-type:unauthorized");
    expect(body.status).toBe(401);

    await app.close();
  });

  it("verifies RS256 JWTs and normalizes claims into request.auth", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const spki = await exportSPKI(publicKey);

    const env = loadEnv({
      NODE_ENV: "test",
      JWT_ISSUER: "https://auth.example.test",
      JWT_AUDIENCE: "openbase-api",
      JWT_PUBLIC_KEY: spki,
      JWT_ALGORITHMS: "RS256,EdDSA",
    });

    const app = await buildApp({ env });
    app.get(
      "/orders",
      {
        onRequest: [app.authenticate, app.requireScopes(["orders:read"])],
      },
      async (request) => ({ auth: request.auth }),
    );

    const token = await new SignJWT({
      accountId: "acc-123",
      role: "warehouse_picker",
      scopes: ["orders:read", "shipments:create"],
    })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("user-456")
      .setIssuer("https://auth.example.test")
      .setAudience("openbase-api")
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey);

    const response = await app.inject({
      method: "GET",
      url: "/orders",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      auth: {
        actorId: "user-456",
        accountId: "acc-123",
        actorType: "user",
        role: "warehouse_picker",
        scopes: ["orders:read", "shipments:create"],
      },
    });

    await app.close();
  });

  it("rejects JWTs with invalid issuer or missing accountId claim", async () => {
    const { publicKey, privateKey } = await generateKeyPair("EdDSA");
    const spki = await exportSPKI(publicKey);

    const env = loadEnv({
      NODE_ENV: "test",
      JWT_ISSUER: "https://auth.example.test",
      JWT_AUDIENCE: "openbase-api",
      JWT_PUBLIC_KEY: spki,
      JWT_ALGORITHMS: "EdDSA",
    });

    const app = await buildApp({ env });
    app.get("/orders", { onRequest: [app.authenticate] }, async (request) => ({
      auth: request.auth,
    }));

    const wrongIssuerToken = await new SignJWT({
      accountId: "acc-123",
      role: "admin",
      scopes: ["orders:read"],
    })
      .setProtectedHeader({ alg: "EdDSA" })
      .setSubject("user-1")
      .setIssuer("https://evil.example.test")
      .setAudience("openbase-api")
      .setExpirationTime("10m")
      .sign(privateKey);

    const wrongIssuerRes = await app.inject({
      method: "GET",
      url: "/orders",
      headers: { authorization: `Bearer ${wrongIssuerToken}` },
    });
    expect(wrongIssuerRes.statusCode).toBe(401);

    const missingAccountToken = await new SignJWT({
      role: "admin",
      scopes: ["orders:read"],
    })
      .setProtectedHeader({ alg: "EdDSA" })
      .setSubject("user-1")
      .setIssuer("https://auth.example.test")
      .setAudience("openbase-api")
      .setExpirationTime("10m")
      .sign(privateKey);

    const missingAccountRes = await app.inject({
      method: "GET",
      url: "/orders",
      headers: { authorization: `Bearer ${missingAccountToken}` },
    });
    expect(missingAccountRes.statusCode).toBe(401);

    await app.close();
  });

  it("authenticates valid API keys, throttles lastUsedAt updates, and rejects revoked/expired keys", async () => {
    const valid = generateApiKey();
    const revoked = generateApiKey();
    const expired = generateApiKey();

    const records = new Map<string, ApiKeyRecord>([
      [
        valid.keyHash,
        {
          id: "key-1",
          accountId: "acc-999",
          keyPrefix: valid.keyPrefix,
          role: "manager",
          scopes: ["orders:read", "orders:write"],
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: null,
          lastUsedAt: null,
        },
      ],
      [
        revoked.keyHash,
        {
          id: "key-2",
          accountId: "acc-999",
          keyPrefix: revoked.keyPrefix,
          role: "manager",
          scopes: ["orders:read"],
          expiresAt: null,
          revokedAt: new Date(),
          lastUsedAt: null,
        },
      ],
      [
        expired.keyHash,
        {
          id: "key-3",
          accountId: "acc-999",
          keyPrefix: expired.keyPrefix,
          role: "manager",
          scopes: ["orders:read"],
          expiresAt: new Date(Date.now() - 10_000),
          revokedAt: null,
          lastUsedAt: null,
        },
      ],
    ]);

    const touchSpy = vi.fn().mockResolvedValue(undefined);

    const app = await buildApp({
      env: loadEnv({ NODE_ENV: "test" }),
      auth: {
        findApiKeyByHash: async (hash) => records.get(hash),
        touchApiKeyLastUsed: touchSpy,
      },
    });

    app.get(
      "/orders",
      {
        onRequest: [app.authenticate, app.requireScopes(["orders:read"])],
      },
      async (request) => ({ auth: request.auth }),
    );

    app.post(
      "/integrations",
      {
        onRequest: [
          app.authenticate,
          app.requireScopes(["integrations:write"]),
        ],
      },
      async () => ({ ok: true }),
    );

    const validRes = await app.inject({
      method: "GET",
      url: "/orders",
      headers: { "x-api-key": valid.plaintextKey },
    });
    expect(validRes.statusCode).toBe(200);
    expect(validRes.json()).toEqual({
      auth: {
        actorId: "key-1",
        accountId: "acc-999",
        actorType: "api_key",
        role: "manager",
        scopes: ["orders:read", "orders:write"],
      },
    });
    expect(touchSpy).toHaveBeenCalledTimes(1);

    const forbiddenRes = await app.inject({
      method: "POST",
      url: "/integrations",
      headers: { authorization: `ApiKey ${valid.plaintextKey}` },
    });
    expect(forbiddenRes.statusCode).toBe(403);
    expect(forbiddenRes.json().type).toBe("urn:problem-type:forbidden");

    const revokedRes = await app.inject({
      method: "GET",
      url: "/orders",
      headers: { "x-api-key": revoked.plaintextKey },
    });
    expect(revokedRes.statusCode).toBe(401);

    const expiredRes = await app.inject({
      method: "GET",
      url: "/orders",
      headers: { "x-api-key": expired.plaintextKey },
    });
    expect(expiredRes.statusCode).toBe(401);

    await app.close();
  });
});
