import { describe, expect, it, vi } from "vitest";
import type { EncryptedCredentialsDto } from "@openbase/contracts";
import { refreshOAuthCredentialsLocked, type DbClient } from "../src/index";

const ENVELOPE: EncryptedCredentialsDto = {
  ciphertext: "cipher-1",
  iv: "iv-1",
  tag: "tag-1",
};

function createMockDb(lockedRow: Record<string, unknown> | null) {
  const updatedValues: Record<string, unknown>[] = [];
  const tx = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          for: vi.fn().mockResolvedValue(lockedRow ? [lockedRow] : []),
        }),
      }),
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn((vals: Record<string, unknown>) => {
        updatedValues.push(vals);
        return { where: vi.fn().mockResolvedValue([]) };
      }),
    }),
  };
  const db = {
    transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) =>
      cb(tx),
    ),
  } as unknown as DbClient;
  return { db, updatedValues };
}

describe("refreshOAuthCredentialsLocked", () => {
  it("returns null when the integration row does not exist", async () => {
    const { db } = createMockDb(null);
    const result = await refreshOAuthCredentialsLocked({
      db,
      integrationId: "int-missing",
      decrypt: () => ({}),
      encrypt: () => ENVELOPE,
      isExpiringSoon: () => true,
      refresh: vi.fn(),
    });
    expect(result).toBeNull();
  });

  it("skips refresh when another worker already rotated the access token under forceRefresh", async () => {
    const { db, updatedValues } = createMockDb({
      id: "int-1",
      status: "ACTIVE",
      encryptedCredentials: ENVELOPE,
      config: { authMode: "oauth" },
    });
    const refresh = vi.fn();

    const result = await refreshOAuthCredentialsLocked({
      db,
      integrationId: "int-1",
      initialAccessToken: "old-token",
      forceRefresh: true,
      decrypt: () => ({ accessToken: "new-token-from-other-worker" }),
      encrypt: () => ENVELOPE,
      isExpiringSoon: () => true,
      refresh,
    });

    expect(refresh).not.toHaveBeenCalled();
    expect(updatedValues).toHaveLength(0);
    expect(result?.refreshed).toBe(false);
    expect(result?.decrypted["accessToken"]).toBe(
      "new-token-from-other-worker",
    );
  });

  it("persists rotated credentials and updated config when refresh succeeds", async () => {
    const { db, updatedValues } = createMockDb({
      id: "int-1",
      status: "ERROR",
      encryptedCredentials: ENVELOPE,
      config: { sandbox: true, authError: "expired" },
    });
    const expiresAt = Date.now() + 3600_000;
    const encrypt = vi.fn(
      (raw: Record<string, unknown>): EncryptedCredentialsDto => ({
        ciphertext: String(raw["accessToken"]),
        iv: "iv-2",
        tag: "tag-2",
      }),
    );

    const result = await refreshOAuthCredentialsLocked({
      db,
      integrationId: "int-1",
      forceRefresh: false,
      decrypt: () => ({ accessToken: "old", refreshToken: "rt-old" }),
      encrypt,
      isExpiringSoon: () => true,
      refresh: vi.fn().mockResolvedValue({
        accessToken: "fresh-at",
        refreshToken: "fresh-rt",
        expiresAt,
      }),
    });

    expect(result?.refreshed).toBe(true);
    expect(result?.status).toBe("ACTIVE");
    expect(updatedValues).toHaveLength(1);
    expect(updatedValues[0]).toMatchObject({
      status: "ACTIVE",
      encryptedCredentials: {
        ciphertext: "fresh-at",
        iv: "iv-2",
        tag: "tag-2",
      },
      config: {
        sandbox: true,
        authMode: "oauth",
        hasRefreshToken: true,
        tokenExpiresAt: new Date(expiresAt).toISOString(),
        authError: null,
      },
    });
  });

  it("returns existing credentials untouched when refresh callback returns null", async () => {
    const { db, updatedValues } = createMockDb({
      id: "int-1",
      status: "ACTIVE",
      encryptedCredentials: ENVELOPE,
      config: {},
    });

    const result = await refreshOAuthCredentialsLocked({
      db,
      integrationId: "int-1",
      decrypt: () => ({ accessToken: "current" }),
      encrypt: () => ENVELOPE,
      isExpiringSoon: () => true,
      refresh: vi.fn().mockResolvedValue(null),
    });

    expect(result?.refreshed).toBe(false);
    expect(updatedValues).toHaveLength(0);
    expect(result?.decrypted["accessToken"]).toBe("current");
  });
});
