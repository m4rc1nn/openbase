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
});
