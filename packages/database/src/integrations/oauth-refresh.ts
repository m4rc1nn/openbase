import type {
  EncryptedCredentialsDto,
  IntegrationConfig,
  IntegrationStatus,
} from "@openbase/contracts";
import { eq } from "drizzle-orm";
import type { DbClient } from "../client";
import { integrations } from "../schema/integrations";

export interface OAuthTokenRefreshResult {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
}

export interface LockedOAuthRefreshParams<
  TCredentials extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly db: DbClient;
  readonly integrationId: string;
  readonly initialAccessToken?: string;
  readonly forceRefresh?: boolean;
  readonly decrypt: (encrypted: EncryptedCredentialsDto) => TCredentials;
  readonly encrypt: (raw: TCredentials) => EncryptedCredentialsDto;
  readonly isExpiringSoon: (decrypted: TCredentials) => boolean;
  readonly refresh: (
    latestDecrypted: TCredentials,
    latestConfig: IntegrationConfig,
  ) => Promise<OAuthTokenRefreshResult | null>;
}

export interface LockedOAuthRefreshOutcome<
  TCredentials extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly decrypted: TCredentials;
  readonly config: IntegrationConfig;
  readonly status: IntegrationStatus | string;
  readonly refreshed: boolean;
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
export async function refreshOAuthCredentialsLocked<
  TCredentials extends Record<string, unknown> = Record<string, unknown>,
>(
  params: LockedOAuthRefreshParams<TCredentials>,
): Promise<LockedOAuthRefreshOutcome<TCredentials> | null> {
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
    const latestConfig: IntegrationConfig = { ...locked.config };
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

    const updatedRaw: TCredentials = {
      ...latestDecrypted,
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken,
      tokenExpiresAt: tokenResult.expiresAt,
    };
    const encrypted = encrypt(updatedRaw);
    const nextConfig: IntegrationConfig = {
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
