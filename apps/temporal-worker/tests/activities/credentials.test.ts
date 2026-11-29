import { describe, it, expect, vi } from "vitest";
import { ApplicationFailure } from "@temporalio/activity";
import type { DbClient } from "@openbase/database";
import {
  AllegroAuthenticationError,
  AllegroAuthorizationError,
} from "@openbase/integration-allegro";
import { CredentialVault } from "@openbase/security";
import {
  resolveFreshIntegrationRuntimeCredentials,
  withFreshIntegrationCredentials,
  type IntegrationCredentialSource,
} from "../../src/activities/credentials";

const SECRET_HEX =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function createFakeDb(initialRow: {
  id: string;
  accountId: string;
  provider: string;
  encryptedCredentials: IntegrationCredentialSource["encryptedCredentials"];
  config: Record<string, unknown>;
  status?: string;
}) {
  const row = { ...initialRow, status: initialRow.status ?? "ACTIVE" };
  const updateCalls: Array<Record<string, unknown>> = [];

  const makeUpdateBuilder = () => ({
    set: (values: Record<string, unknown>) => ({
      where: async () => {
        updateCalls.push(values);
        if (typeof values["status"] === "string") {
          row.status = values["status"];
        }
        if (values["encryptedCredentials"]) {
          row.encryptedCredentials = values[
            "encryptedCredentials"
          ] as IntegrationCredentialSource["encryptedCredentials"];
        }
        if (values["config"]) {
          row.config = values["config"] as Record<string, unknown>;
        }
      },
    }),
  });

  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: async () => [row],
        }),
      }),
    }),
    update: makeUpdateBuilder,
  };

  const db = {
    transaction: async <T>(fn: (t: typeof tx) => Promise<T>): Promise<T> =>
      fn(tx),
    update: makeUpdateBuilder,
  };

  return {
    db: db as unknown as DbClient,
    row,
    updateCalls,
  };
}

describe("Allegro DB-locked OAuth2 token refresh & error classification", () => {
  const vault = new CredentialVault(SECRET_HEX);

  it("refreshes expiring Allegro token under DB row lock and persists rotated credentials", async () => {
    const encrypted = vault.encrypt({
      accessToken: "old-access",
      refreshToken: "old-refresh",
      tokenExpiresAt: Date.now() + 30_000,
      clientId: "cid",
      clientSecret: "csec",
    });

    const integration: IntegrationCredentialSource = {
      id: "int-1",
      accountId: "acc-1",
      provider: "ALLEGRO",
      encryptedCredentials: encrypted,
      config: { sandbox: false },
    };

    const { db, row, updateCalls } = createFakeDb({
      ...integration,
      config: { sandbox: false },
    });

    const fetcher: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          access_token: "fresh-access",
          refresh_token: "fresh-refresh",
          expires_in: 43200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const resolved = await resolveFreshIntegrationRuntimeCredentials(
      db,
      vault,
      integration,
      { fetcher },
    );

    expect(resolved["accessToken"]).toBe("fresh-access");
    expect(resolved["refreshToken"]).toBe("fresh-refresh");
    expect(updateCalls).toHaveLength(1);
    const decryptedStored = vault.decrypt(row.encryptedCredentials);
    expect(decryptedStored["accessToken"]).toBe("fresh-access");
    expect(decryptedStored["refreshToken"]).toBe("fresh-refresh");
    expect(row.config["hasRefreshToken"]).toBe(true);
    expect(row.config["authMode"]).toBe("oauth");
  });

  it("marks integration ERROR and throws non-retryable when refresh token is rejected", async () => {
    const encrypted = vault.encrypt({
      accessToken: "old-access",
      refreshToken: "revoked-refresh",
      tokenExpiresAt: Date.now() - 10_000,
      clientId: "cid",
      clientSecret: "csec",
    });

    const integration: IntegrationCredentialSource = {
      id: "int-2",
      accountId: "acc-1",
      provider: "ALLEGRO",
      encryptedCredentials: encrypted,
      config: { sandbox: false },
    };

    const { db, row } = createFakeDb({
      ...integration,
      config: { sandbox: false },
    });

    const fetcher: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description: "Refresh token revoked",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      resolveFreshIntegrationRuntimeCredentials(db, vault, integration, {
        fetcher,
      }),
    ).rejects.toBeInstanceOf(ApplicationFailure);

    expect(row.status).toBe("ERROR");
    expect(row.config["hasRefreshToken"]).toBe(false);
    expect(String(row.config["authError"])).toContain("Refresh token revoked");
  });

  it("retries once with forced refresh on 401 and does not refresh on 403", async () => {
    const encrypted = vault.encrypt({
      accessToken: "stale-but-not-expired-locally",
      refreshToken: "valid-refresh",
      tokenExpiresAt: Date.now() + 3_600_000,
      clientId: "cid",
      clientSecret: "csec",
    });

    const integration: IntegrationCredentialSource = {
      id: "int-3",
      accountId: "acc-1",
      provider: "ALLEGRO",
      encryptedCredentials: encrypted,
      config: { sandbox: false },
    };

    const { db } = createFakeDb({
      ...integration,
      config: { sandbox: false },
    });

    const fetcher: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          access_token: "rotated-after-401",
          refresh_token: "rotated-refresh",
          expires_in: 43200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    let attempts = 0;
    const result = await withFreshIntegrationCredentials(
      db,
      vault,
      integration,
      async (creds) => {
        attempts += 1;
        if (attempts === 1) {
          throw new AllegroAuthenticationError("getOffers", "Expired");
        }
        return creds["accessToken"];
      },
      { fetcher },
    );

    expect(attempts).toBe(2);
    expect(result).toBe("rotated-after-401");

    await expect(
      withFreshIntegrationCredentials(
        db,
        vault,
        integration,
        async () => {
          throw new AllegroAuthorizationError("getOffers", "Missing scope");
        },
        { fetcher },
      ),
    ).rejects.toMatchObject({
      type: "AllegroAuthorizationError",
    });
  });
});
