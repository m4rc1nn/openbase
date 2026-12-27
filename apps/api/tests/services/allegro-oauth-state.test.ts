import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@openbase/authorization";
import type { DbClient } from "@openbase/database";
import { registerAllegroPlugins } from "@openbase/integration-allegro";
import { IntegrationRegistry } from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import { UnprocessableEntityError } from "../../src/lib/errors/domain-errors";
import { createDrizzleIntegrationsService } from "../../src/services/integrations.service";

const SECRET = "a".repeat(64);
const VAULT = new CredentialVault(SECRET);

function makeTestRegistry(): IntegrationRegistry {
  const registry = new IntegrationRegistry();
  registerAllegroPlugins(registry);
  return registry;
}

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440001",
  actorId: "550e8400-e29b-41d4-a716-446655440002",
  actorType: "user",
  role: "admin",
  scopes: ["integrations:read", "integrations:write"],
};

const OTHER_AUTH: AuthContext = {
  ...AUTH,
  accountId: "550e8400-e29b-41d4-a716-446655440099",
};

function makeEmptyDb(): DbClient {
  const consumedNonces = new Set<string>();
  return {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockImplementation((val: Record<string, unknown>) => ({
        onConflictDoNothing: vi.fn().mockReturnValue({
          returning: vi.fn().mockImplementation(async () => {
            const nonce = typeof val.nonce === "string" ? val.nonce : "";
            if (consumedNonces.has(nonce)) {
              return [];
            }
            consumedNonces.add(nonce);
            return [{ nonce }];
          }),
        }),
        returning: vi.fn().mockResolvedValue([
          {
            id: "550e8400-e29b-41d4-a716-446655440050",
            accountId: AUTH.accountId,
            type: "MARKETPLACE",
            provider: "ALLEGRO",
            name: "Allegro Test",
            status: "ACTIVE",
            config: { sandbox: true, authMode: "oauth", hasRefreshToken: true },
            encryptedCredentials: VAULT.encrypt({ accessToken: "ok" }),
            parentIntegrationId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      })),
    }),
    transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            onConflictDoNothing: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: "550e8400-e29b-41d4-a716-446655440060",
                  accountId: AUTH.accountId,
                  integrationId: "550e8400-e29b-41d4-a716-446655440050",
                  triggerSource: "INITIAL",
                  status: "PENDING",
                },
              ]),
            }),
            returning: vi.fn().mockResolvedValue([
              {
                id: "550e8400-e29b-41d4-a716-446655440050",
                accountId: AUTH.accountId,
                type: "MARKETPLACE",
                provider: "ALLEGRO",
                name: "Allegro Test",
                status: "ACTIVE",
                config: {
                  sandbox: true,
                  authMode: "oauth",
                  hasRefreshToken: true,
                },
                encryptedCredentials: VAULT.encrypt({ accessToken: "ok" }),
                parentIntegrationId: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ]),
          }),
        }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      }),
    ),
  } as unknown as DbClient;
}

describe("Allegro OAuth stateless encrypted state", () => {
  it("exchanges a state token created by a separate service instance and rejects replay", async () => {
    const mockFetch: typeof fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: "acc-1",
          refresh_token: "ref-1",
          expires_in: 43200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const registry = makeTestRegistry();
    const sharedDb = makeEmptyDb();
    const svcA = createDrizzleIntegrationsService(sharedDb, () => VAULT, {
      registry,
      allegroClientId: "cid",
      allegroClientSecret: "csecret",
      allegroRedirectUri: "http://localhost:3000/integrations/allegro/callback",
      stateSecret: SECRET,
      fetcher: mockFetch,
    });
    const svcB = createDrizzleIntegrationsService(sharedDb, () => VAULT, {
      registry,
      allegroClientId: "cid",
      allegroClientSecret: "csecret",
      allegroRedirectUri: "http://localhost:3000/integrations/allegro/callback",
      stateSecret: SECRET,
      fetcher: mockFetch,
    });

    const start = await svcA.startProviderOAuth(AUTH, "ALLEGRO", {
      name: "Allegro Test",
      sandbox: true,
    });
    const state = new URL(start.authorizeUrl).searchParams.get("state") ?? "";
    expect(state.length).toBeGreaterThan(20);

    const exchanged = await svcB.exchangeProviderOAuth(AUTH, "ALLEGRO", {
      code: "auth-code-123",
      state,
    });
    expect(exchanged.mode).toBe("created");

    await expect(
      svcB.exchangeProviderOAuth(AUTH, "ALLEGRO", {
        code: "auth-code-123",
        state,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("rejects tampered state and wrong-account state with UnprocessableEntityError", async () => {
    const svc = createDrizzleIntegrationsService(makeEmptyDb(), () => VAULT, {
      registry: makeTestRegistry(),
      allegroClientId: "cid",
      allegroClientSecret: "csecret",
      allegroRedirectUri: "http://localhost:3000/integrations/allegro/callback",
      stateSecret: SECRET,
    });

    const start = await svc.startProviderOAuth(AUTH, "ALLEGRO", {
      name: "Allegro Test",
      sandbox: true,
    });
    const state = new URL(start.authorizeUrl).searchParams.get("state") ?? "";

    await expect(
      svc.exchangeProviderOAuth(AUTH, "ALLEGRO", {
        code: "c",
        state: `${state}tamper`,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    await expect(
      svc.exchangeProviderOAuth(OTHER_AUTH, "ALLEGRO", { code: "c", state }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("prefers server-configured redirect URI, rejects mismatched client URI, and enforces HTTPS outside local dev", async () => {
    const registry = makeTestRegistry();
    const configuredUri =
      "https://ops.example.com/integrations/allegro/callback";
    const svcConfigured = createDrizzleIntegrationsService(
      makeEmptyDb(),
      () => VAULT,
      {
        registry,
        env: {
          NODE_ENV: "production",
          ALLEGRO_CLIENT_ID: "cid",
          ALLEGRO_CLIENT_SECRET: "csecret",
          ALLEGRO_REDIRECT_URI: configuredUri,
          CORS_ORIGIN: "https://evil.example.com",
        },
        stateSecret: SECRET,
      },
    );

    const startDefault = await svcConfigured.startProviderOAuth(
      AUTH,
      "ALLEGRO",
      {
        name: "Allegro Prod",
        sandbox: false,
      },
    );
    expect(startDefault.redirectUri).toBe(configuredUri);

    await expect(
      svcConfigured.startProviderOAuth(AUTH, "ALLEGRO", {
        name: "Allegro Prod",
        redirectUri: "https://evil.example.com/integrations/allegro/callback",
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const svcPublicUrl = createDrizzleIntegrationsService(
      makeEmptyDb(),
      () => VAULT,
      {
        registry,
        env: {
          NODE_ENV: "production",
          ALLEGRO_CLIENT_ID: "cid",
          ALLEGRO_CLIENT_SECRET: "csecret",
          OPENBASE_PUBLIC_URL: "https://app.openbase.test/",
          CORS_ORIGIN: "https://cors-only.example.com",
        },
        stateSecret: SECRET,
      },
    );

    const fromPublic = await svcPublicUrl.startProviderOAuth(AUTH, "ALLEGRO", {
      name: "Allegro Public URL",
      sandbox: false,
    });
    expect(fromPublic.redirectUri).toBe(
      "https://app.openbase.test/integrations/allegro/callback",
    );

    await expect(
      svcPublicUrl.startProviderOAuth(AUTH, "ALLEGRO", {
        name: "Allegro Public URL",
        redirectUri:
          "https://cors-only.example.com/integrations/allegro/callback",
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const svcProdNoConfig = createDrizzleIntegrationsService(
      makeEmptyDb(),
      () => VAULT,
      {
        registry,
        env: {
          NODE_ENV: "production",
          ALLEGRO_CLIENT_ID: "cid",
          ALLEGRO_CLIENT_SECRET: "csecret",
          CORS_ORIGIN: "https://cors-only.example.com",
        },
        stateSecret: SECRET,
      },
    );

    await expect(
      svcProdNoConfig.startProviderOAuth(AUTH, "ALLEGRO", {
        name: "Allegro Prod No Redirect",
        redirectUri:
          "https://cors-only.example.com/integrations/allegro/callback",
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const svcHttpProd = createDrizzleIntegrationsService(
      makeEmptyDb(),
      () => VAULT,
      {
        registry,
        env: {
          NODE_ENV: "production",
          ALLEGRO_CLIENT_ID: "cid",
          ALLEGRO_CLIENT_SECRET: "csecret",
          ALLEGRO_REDIRECT_URI:
            "http://ops.example.com/integrations/allegro/callback",
        },
        stateSecret: SECRET,
      },
    );

    await expect(
      svcHttpProd.startProviderOAuth(AUTH, "ALLEGRO", {
        name: "Allegro Insecure Prod",
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const svcNonLoopbackHttp = createDrizzleIntegrationsService(
      makeEmptyDb(),
      () => VAULT,
      {
        registry,
        env: {
          NODE_ENV: "development",
          ALLEGRO_CLIENT_ID: "cid",
          ALLEGRO_CLIENT_SECRET: "csecret",
          ALLEGRO_REDIRECT_URI:
            "http://remote.example.com/integrations/allegro/callback",
        },
        stateSecret: SECRET,
      },
    );

    await expect(
      svcNonLoopbackHttp.startProviderOAuth(AUTH, "ALLEGRO", {
        name: "Allegro Remote HTTP",
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("rejects wrong actorId and mismatched exchange redirectUri without consuming the nonce", async () => {
    const mockFetch: typeof fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: "acc-1",
          refresh_token: "ref-1",
          expires_in: 43200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const sameTenantOtherUser: AuthContext = {
      ...AUTH,
      actorId: "550e8400-e29b-41d4-a716-446655440077",
    };

    const db = makeEmptyDb();
    const svc = createDrizzleIntegrationsService(db, () => VAULT, {
      registry: makeTestRegistry(),
      allegroClientId: "cid",
      allegroClientSecret: "csecret",
      allegroRedirectUri: "http://localhost:3000/integrations/allegro/callback",
      stateSecret: SECRET,
      fetcher: mockFetch,
    });

    const start = await svc.startProviderOAuth(AUTH, "ALLEGRO", {
      name: "Allegro Actor Bound",
      sandbox: true,
    });
    const state = new URL(start.authorizeUrl).searchParams.get("state") ?? "";

    await expect(
      svc.exchangeProviderOAuth(sameTenantOtherUser, "ALLEGRO", {
        code: "auth-code",
        state,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    await expect(
      svc.exchangeProviderOAuth(AUTH, "ALLEGRO", {
        code: "auth-code",
        state,
        redirectUri: "http://localhost:3000/integrations/other/callback",
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const ok = await svc.exchangeProviderOAuth(AUTH, "ALLEGRO", {
      code: "auth-code",
      state,
      redirectUri: "http://localhost:3000/integrations/allegro/callback",
    });
    expect(ok.mode).toBe("created");
  });
});
