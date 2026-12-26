import {
  resolveIntegrationBaseUrl,
  type EncryptedCredentialsDto,
} from "@openbase/contracts";
import {
  eq,
  integrations,
  refreshOAuthCredentialsLocked,
  type DbClient,
} from "@openbase/database";
import {
  AllegroOAuthTokenError,
  isAllegroTokenExpiringSoon,
  refreshAllegroOAuthToken,
  resolveAllegroAuthBaseUrl,
} from "@openbase/integration-allegro";
import type { CredentialVault } from "@openbase/security";

export interface AllegroCredentialSource {
  readonly id: string;
  readonly provider: string;
  readonly encryptedCredentials: EncryptedCredentialsDto;
  readonly config?: unknown;
}

export interface AllegroOAuthClientConfig {
  readonly allegroClientId?: string;
  readonly allegroClientSecret?: string;
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readTokenExpiresAt(value: unknown): number | string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  return undefined;
}

function toRecordOrUndefined(
  value: unknown,
): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value));
  }
  return undefined;
}

function applyResolvedBaseUrl(
  provider: string,
  decrypted: Record<string, unknown>,
  config: unknown,
): Record<string, unknown> {
  const resolvedBaseUrl = resolveIntegrationBaseUrl(
    provider,
    decrypted,
    toRecordOrUndefined(config),
  );
  if (resolvedBaseUrl) {
    decrypted["baseUrl"] = resolvedBaseUrl;
  }
  return decrypted;
}

/**
 * Decrypts integration credentials and refreshes expiring Allegro OAuth2 tokens
 * under a PostgreSQL `SELECT ... FOR UPDATE` lock shared with `temporal-worker`.
 */
export async function resolveFreshAllegroCredentials(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly integration: AllegroCredentialSource;
  readonly oauth?: AllegroOAuthClientConfig;
  readonly forceRefresh?: boolean;
  readonly fetcher?: typeof fetch;
}): Promise<Record<string, unknown>> {
  const {
    db,
    getVault,
    integration,
    oauth,
    forceRefresh = false,
    fetcher,
  } = params;
  const vault = getVault();
  const initialDecrypted = applyResolvedBaseUrl(
    integration.provider,
    vault.decrypt(integration.encryptedCredentials),
    integration.config,
  );

  if (integration.provider.trim().toUpperCase() !== "ALLEGRO") {
    return initialDecrypted;
  }

  const initialExpiresAt = readTokenExpiresAt(
    initialDecrypted["tokenExpiresAt"],
  );
  if (!forceRefresh && !isAllegroTokenExpiringSoon(initialExpiresAt)) {
    return initialDecrypted;
  }

  const fallbackClientId = oauth?.allegroClientId?.trim();
  const fallbackClientSecret = oauth?.allegroClientSecret?.trim();

  const initialRefreshToken = readOptionalString(
    initialDecrypted["refreshToken"],
  );
  const initialClientId =
    readOptionalString(initialDecrypted["clientId"]) || fallbackClientId;
  const initialClientSecret =
    readOptionalString(initialDecrypted["clientSecret"]) ||
    fallbackClientSecret;

  if (!initialRefreshToken || !initialClientId || !initialClientSecret) {
    return initialDecrypted;
  }

  try {
    const outcome = await refreshOAuthCredentialsLocked({
      db,
      integrationId: integration.id,
      initialAccessToken: readOptionalString(initialDecrypted["accessToken"]),
      forceRefresh,
      decrypt: (encrypted) => vault.decrypt(encrypted),
      encrypt: (raw) => vault.encrypt(raw),
      isExpiringSoon: (decrypted) =>
        isAllegroTokenExpiringSoon(
          readTokenExpiresAt(decrypted["tokenExpiresAt"]),
        ),
      refresh: async (latestDecrypted, latestConfig) => {
        const refreshToken = readOptionalString(
          latestDecrypted["refreshToken"],
        );
        const clientId =
          readOptionalString(latestDecrypted["clientId"]) || fallbackClientId;
        const clientSecret =
          readOptionalString(latestDecrypted["clientSecret"]) ||
          fallbackClientSecret;
        if (!refreshToken || !clientId || !clientSecret) {
          return null;
        }
        const resolvedBaseUrl = resolveIntegrationBaseUrl(
          integration.provider,
          latestDecrypted,
          latestConfig,
        );
        return refreshAllegroOAuthToken({
          clientId,
          clientSecret,
          refreshToken,
          authBaseUrl: resolveAllegroAuthBaseUrl(resolvedBaseUrl),
          fetcher,
        });
      },
    });

    if (!outcome) {
      return initialDecrypted;
    }

    return applyResolvedBaseUrl(
      integration.provider,
      outcome.decrypted,
      outcome.config,
    );
  } catch (err: unknown) {
    if (err instanceof AllegroOAuthTokenError && err.isInvalidGrant) {
      const baseConfig = toRecordOrUndefined(integration.config) ?? {};
      await db
        .update(integrations)
        .set({
          status: "ERROR",
          config: {
            ...baseConfig,
            hasRefreshToken: false,
            authError: err.message,
          },
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, integration.id));
    }
    throw err;
  }
}
