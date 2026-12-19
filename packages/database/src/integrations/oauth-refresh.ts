import type { EncryptedCredentialsDto } from "@openbase/contracts";
import { eq } from "drizzle-orm";
import type { DbClient } from "../client";
import { integrations } from "../schema/integrations";

export interface OAuthTokenRefreshResult {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
}

export interface LockedOAuthRefreshParams {
  readonly db: DbClient;
  readonly integrationId: string;
  readonly initialAccessToken?: string;
  readonly forceRefresh?: boolean;
  readonly decrypt: (
    encrypted: EncryptedCredentialsDto,
  ) => Record<string, unknown>;
  readonly encrypt: (raw: Record<string, unknown>) => EncryptedCredentialsDto;
  readonly isExpiringSoon: (decrypted: Record<string, unknown>) => boolean;
  readonly refresh: (
    latestDecrypted: Record<string, unknown>,
    latestConfig: Record<string, unknown>,
  ) => Promise<OAuthTokenRefreshResult | null>;
}

export interface LockedOAuthRefreshOutcome {
  readonly decrypted: Record<string, unknown>;
  readonly config: Record<string, unknown>;
  readonly status: string;
  readonly refreshed: boolean;
}

function toPlainRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return { ...value };
  }
  return {};
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Executes a provider-agnostic OAuth2 token refresh inside a PostgreSQL
 * `SELECT ... FOR UPDATE` transaction with double-checked concurrency protection.
 * Returns `null` when the integration row no longer exists.
 */
export async function refreshOAuthCredentialsLocked(
  params: LockedOAuthRefreshParams,
): Promise<LockedOAuthRefreshOutcome | null> {
  const {
    db,
    integrationId,
    initialAccessToken,
    forceRefresh = false,
    decrypt,
    encrypt,
    isExpiringSoon,
    refresh,
  } = params;

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(integrations)
      .where(eq(integrations.id, integrationId))
      .for("update");

    if (!locked) {
      return null;
    }

    const latestDecrypted = decrypt(locked.encryptedCredentials);
    const latestConfig = toPlainRecord(locked.config);
    const latestAccessToken = readNonEmptyString(
      latestDecrypted["accessToken"],
    );

    const refreshedByConcurrentWorker =
      forceRefresh &&
      Boolean(latestAccessToken) &&
      latestAccessToken !== initialAccessToken;

    if (
      refreshedByConcurrentWorker ||
      (!forceRefresh && !isExpiringSoon(latestDecrypted))
    ) {
      return {
        decrypted: latestDecrypted,
        config: latestConfig,
        status: locked.status,
        refreshed: false,
      };
    }

    const tokenResult = await refresh(latestDecrypted, latestConfig);
    if (!tokenResult) {
      return {
        decrypted: latestDecrypted,
        config: latestConfig,
        status: locked.status,
        refreshed: false,
      };
    }

    const updatedRaw: Record<string, unknown> = {
      ...latestDecrypted,
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken,
      tokenExpiresAt: tokenResult.expiresAt,
    };
    const encrypted = encrypt(updatedRaw);
    const nextConfig: Record<string, unknown> = {
      ...latestConfig,
      authMode: "oauth",
      hasRefreshToken: true,
      tokenExpiresAt: new Date(tokenResult.expiresAt).toISOString(),
      authError: null,
    };
    const nextStatus = locked.status === "INACTIVE" ? "INACTIVE" : "ACTIVE";

    await tx
      .update(integrations)
      .set({
        encryptedCredentials: encrypted,
        status: nextStatus,
        config: nextConfig,
        updatedAt: new Date(),
      })
      .where(eq(integrations.id, locked.id));

    return {
      decrypted: updatedRaw,
      config: nextConfig,
      status: nextStatus,
      refreshed: true,
    };
  });
}
