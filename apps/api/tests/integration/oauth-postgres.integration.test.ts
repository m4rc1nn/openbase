import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@openbase/authorization";
import { IntegrationType, type ProviderManifest } from "@openbase/contracts";
import {
  accounts,
  createDb,
  eq,
  inArray,
  oauthNonces,
  type DbClient,
} from "@openbase/database";
import { registerAllegroPlugins } from "@openbase/integration-allegro";
import {
  IntegrationRegistry,
  type IntegrationPlugin,
} from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import { UnprocessableEntityError } from "../../src/lib/errors/domain-errors";
import { createDrizzleIntegrationsService } from "../../src/services/integrations.service";

const RUN_INTEGRATION = process.env.RUN_PG_INTEGRATION === "true";
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://openbase:openbase_dev_password@localhost:5432/openbase";
const SECRET = "b".repeat(64);
const VAULT = new CredentialVault(SECRET);

function makeOtherOAuthPlugin(): IntegrationPlugin {
  const manifest: ProviderManifest = {
    id: "TEST_OAUTH_OTHER",
    displayName: "Test Other OAuth",
    type: IntegrationType.MARKETPLACE,
    bindingMode: null,
    auth: { modes: ["oauth2"] },
    capabilities: { supportsOrderSync: true },
    fields: [],
  };
  return {
    manifest,
    validateCredentials: () => ({ valid: true, value: {} }),
    oauth: {
      isConfigured: () => true,
      getDefaultRedirectUri: () =>
        "https://app.openbase.test/integrations/test_oauth_other/callback",
      resolveClientCredentials: () => ({
        clientId: "other-cid",
        clientSecret: "other-csecret",
      }),
      buildAuthorizeUrl: ({ state }) =>
        `https://other.example.test/authorize?state=${encodeURIComponent(state)}`,
      exchangeAuthorizationCode: async () => ({
        accessToken: "other-acc",
        refreshToken: "other-ref",
        expiresAt: Date.now() + 3600_000,
      }),
      refreshAccessToken: async () => ({
        accessToken: "other-acc",
        refreshToken: "other-ref",
        expiresAt: Date.now() + 3600_000,
      }),
      isTokenExpiringSoon: () => false,
      isInvalidGrantError: () => false,
    },
  };
}

function makeRegistry(): IntegrationRegistry {
  const registry = new IntegrationRegistry();
  registerAllegroPlugins(registry);
  registry.registerPlugin(makeOtherOAuthPlugin());
  return registry;
}

function decodeStateNonce(state: string): string {
  const decoded = JSON.parse(
    Buffer.from(state, "base64url").toString("utf8"),
  ) as { ciphertext: string; iv: string; tag: string };
  const payload = VAULT.decrypt(decoded);
  if (typeof payload["nonce"] !== "string") {
    throw new Error("Expected nonce string in decrypted state payload.");
  }
  return payload["nonce"];
}

function createManualState(params: {
  provider: string;
  accountId: string;
  actorId: string;
  redirectUri: string;
  exp: number;
  nonce: string;
}): string {
  const encrypted = VAULT.encrypt({
    provider: params.provider,
    accountId: params.accountId,
    actorId: params.actorId,
    integrationId: null,
    name: "Manual State Test",
    sandbox: true,
    redirectUri: params.redirectUri,
    exp: params.exp,
    nonce: params.nonce,
  });
  return Buffer.from(JSON.stringify(encrypted), "utf8").toString("base64url");
}

describe.skipIf(!RUN_INTEGRATION)(
  "OAuth2 state & nonce security PostgreSQL integration suite",
  () => {
    let dbA: DbClient;
    let dbB: DbClient;
    let accountAId: string;
    let accountBId: string;
    const createdNonces: string[] = [];

    const REDIRECT_URI =
      "https://app.openbase.test/integrations/allegro/callback";

    beforeAll(async () => {
      dbA = createDb(DATABASE_URL);
      dbB = createDb(DATABASE_URL);
      const stamp = Date.now();
      const [accA] = await dbA
        .insert(accounts)
        .values({ name: "OAuth PG Account A", slug: `oauth-pg-a-${stamp}` })
        .returning({ id: accounts.id });
      const [accB] = await dbB
        .insert(accounts)
        .values({ name: "OAuth PG Account B", slug: `oauth-pg-b-${stamp}` })
        .returning({ id: accounts.id });
      if (!accA || !accB) {
        throw new Error("Failed to insert test accounts.");
      }
      accountAId = accA.id;
      accountBId = accB.id;
    });

    afterAll(async () => {
      if (createdNonces.length > 0) {
        await dbA
          .delete(oauthNonces)
          .where(inArray(oauthNonces.nonce, createdNonces));
      }
      if (accountAId) {
        await dbA.delete(accounts).where(eq(accounts.id, accountAId));
      }
      if (accountBId) {
        await dbA.delete(accounts).where(eq(accounts.id, accountBId));
      }
      await Promise.all([dbA.close(), dbB.close()]);
    });

    const authFor = (accountId: string, actorId: string): AuthContext => ({
      accountId,
      actorId,
      actorType: "user",
      role: "admin",
      scopes: ["integrations:read", "integrations:write"],
    });

    const makeService = (db: DbClient, fetcher: typeof fetch) =>
      createDrizzleIntegrationsService(db, () => VAULT, {
        registry: makeRegistry(),
        env: {
          NODE_ENV: "production",
          ALLEGRO_CLIENT_ID: "cid",
          ALLEGRO_CLIENT_SECRET: "csecret",
          ALLEGRO_REDIRECT_URI: REDIRECT_URI,
        },
        stateSecret: SECRET,
        fetcher,
      });

    it("allows exactly one concurrent exchange for the same nonce across two separate PostgreSQL pools", async () => {
      const tokenExchangeFetch = vi.fn<typeof fetch>().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              access_token: "acc-concurrent",
              refresh_token: "ref-concurrent",
              expires_in: 43200,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      );

      const svcA = makeService(dbA, tokenExchangeFetch);
      const svcB = makeService(dbB, tokenExchangeFetch);
      const auth = authFor(accountAId, "550e8400-e29b-41d4-a716-446655440101");

      const started = await svcA.startProviderOAuth(auth, "ALLEGRO", {
        name: "Concurrent Test",
        sandbox: true,
      });
      const state =
        new URL(started.authorizeUrl).searchParams.get("state") ?? "";
      const nonce = decodeStateNonce(state);
      createdNonces.push(nonce);

      const results = await Promise.allSettled([
        svcA.exchangeProviderOAuth(auth, "ALLEGRO", {
          code: "code-1",
          state,
          redirectUri: REDIRECT_URI,
        }),
        svcB.exchangeProviderOAuth(auth, "ALLEGRO", {
          code: "code-2",
          state,
          redirectUri: REDIRECT_URI,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (fulfilled[0]?.status === "fulfilled") {
        expect(fulfilled[0].value.mode).toBe("created");
      }
      if (rejected[0]?.status === "rejected") {
        expect(rejected[0].reason).toBeInstanceOf(UnprocessableEntityError);
      }
      expect(tokenExchangeFetch).toHaveBeenCalledTimes(1);

      const storedRows = await dbA
        .select({ nonce: oauthNonces.nonce })
        .from(oauthNonces)
        .where(eq(oauthNonces.nonce, nonce));
      expect(storedRows).toHaveLength(1);
    });

    it("rejects cross-user, cross-tenant, wrong-provider, and redirectUri-mismatch replays without burning the valid nonce", async () => {
      const tokenExchangeFetch = vi.fn<typeof fetch>().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              access_token: "acc-replay",
              refresh_token: "ref-replay",
              expires_in: 43200,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      );

      const svcA = makeService(dbA, tokenExchangeFetch);
      const svcB = makeService(dbB, tokenExchangeFetch);
      const initiator = authFor(
        accountAId,
        "550e8400-e29b-41d4-a716-446655440201",
      );
      const otherUserSameTenant = authFor(
        accountAId,
        "550e8400-e29b-41d4-a716-446655440202",
      );
      const otherTenant = authFor(
        accountBId,
        "550e8400-e29b-41d4-a716-446655440201",
      );

      const started = await svcA.startProviderOAuth(initiator, "ALLEGRO", {
        name: "Replay Guard Test",
        sandbox: true,
      });
      const state =
        new URL(started.authorizeUrl).searchParams.get("state") ?? "";
      const nonce = decodeStateNonce(state);
      createdNonces.push(nonce);

      await expect(
        svcB.exchangeProviderOAuth(otherUserSameTenant, "ALLEGRO", {
          code: "code-x",
          state,
          redirectUri: REDIRECT_URI,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);

      await expect(
        svcB.exchangeProviderOAuth(otherTenant, "ALLEGRO", {
          code: "code-x",
          state,
          redirectUri: REDIRECT_URI,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);

      await expect(
        svcB.exchangeProviderOAuth(initiator, "TEST_OAUTH_OTHER", {
          code: "code-x",
          state,
          redirectUri:
            "https://app.openbase.test/integrations/test_oauth_other/callback",
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);

      await expect(
        svcB.exchangeProviderOAuth(initiator, "ALLEGRO", {
          code: "code-x",
          state,
          redirectUri:
            "https://evil.example.test/integrations/allegro/callback",
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);

      expect(tokenExchangeFetch).not.toHaveBeenCalled();

      const valid = await svcA.exchangeProviderOAuth(initiator, "ALLEGRO", {
        code: "code-valid",
        state,
        redirectUri: REDIRECT_URI,
      });
      expect(valid.mode).toBe("created");
      expect(tokenExchangeFetch).toHaveBeenCalledTimes(1);
    });

    it("rejects expired and tampered states without inserting nonces", async () => {
      const tokenExchangeFetch = vi.fn<typeof fetch>();
      const svc = makeService(dbA, tokenExchangeFetch);
      const auth = authFor(accountAId, "550e8400-e29b-41d4-a716-446655440301");

      const expiredNonce = randomBytes(16).toString("hex");
      createdNonces.push(expiredNonce);
      const expiredState = createManualState({
        provider: "ALLEGRO",
        accountId: auth.accountId,
        actorId: auth.actorId,
        redirectUri: REDIRECT_URI,
        exp: Date.now() - 5_000,
        nonce: expiredNonce,
      });

      await expect(
        svc.exchangeProviderOAuth(auth, "ALLEGRO", {
          code: "expired-code",
          state: expiredState,
          redirectUri: REDIRECT_URI,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);

      await expect(
        svc.exchangeProviderOAuth(auth, "ALLEGRO", {
          code: "tampered-code",
          state: `${expiredState}corrupted`,
          redirectUri: REDIRECT_URI,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityError);

      const storedRows = await dbA
        .select({ nonce: oauthNonces.nonce })
        .from(oauthNonces)
        .where(eq(oauthNonces.nonce, expiredNonce));
      expect(storedRows).toHaveLength(0);
      expect(tokenExchangeFetch).not.toHaveBeenCalled();
    });
  },
);
