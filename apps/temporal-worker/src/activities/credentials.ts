import { ApplicationFailure } from "@temporalio/activity";
import {
  resolveIntegrationBaseUrl,
  type EncryptedCredentialsDto,
} from "@openbase/contracts";
import {
  AllegroOAuthTokenError,
  AllegroAuthenticationError,
  AllegroAuthorizationError,
  isAllegroTokenExpiringSoon,
  refreshAllegroOAuthToken,
  resolveAllegroAuthBaseUrl,
} from "@openbase/integration-allegro";
import {
  eq,
  integrations,
  refreshOAuthCredentialsLocked,
  type DbClient,
} from "@openbase/database";
import { isRecord, SchemaValidationError } from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";
import { loadEnv } from "../config/env";

export interface IntegrationCredentialSource {
  readonly id: string;
  readonly accountId: string;
  readonly provider: string;
  readonly encryptedCredentials: EncryptedCredentialsDto;
  readonly config?: unknown;
}

export interface ResolveFreshCredentialsOptions {
  readonly forceRefresh?: boolean;
  readonly fetcher?: typeof fetch;
  readonly clientId?: string;
  readonly clientSecret?: string;
}

function attachRuntimeFields(
  decrypted: Record<string, unknown>,
  integration: Pick<
    IntegrationCredentialSource,
    "id" | "accountId" | "provider" | "config"
  >,
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    ...decrypted,
    accountId: integration.accountId,
    integrationId: integration.id,
  };

  const config = isRecord(integration.config) ? integration.config : undefined;
  const resolvedBaseUrl = resolveIntegrationBaseUrl(
    integration.provider,
    result,
    config,
  );
  if (resolvedBaseUrl) {
    result.baseUrl = resolvedBaseUrl;
  }

  return result;
}

export function resolveIntegrationRuntimeCredentials(
  vault: CredentialVault,
  integration: IntegrationCredentialSource,
): Record<string, unknown> {
  const decrypted = vault.decrypt(integration.encryptedCredentials);
  return attachRuntimeFields(decrypted, integration);
}

function readOptionalNonEmptyString(value: unknown): string | undefined {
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

async function markIntegrationAuthError(
  db: DbClient,
  integration: Pick<IntegrationCredentialSource, "id" | "config">,
  message: string,
  clearRefreshFlag: boolean,
): Promise<void> {
  const baseConfig = isRecord(integration.config)
    ? { ...integration.config }
    : {};
  await db
    .update(integrations)
    .set({
      status: "ERROR",
      config: {
        ...baseConfig,
        ...(clearRefreshFlag ? { hasRefreshToken: false } : {}),
        authError: message,
      },
      updatedAt: new Date(),
    })
    .where(eq(integrations.id, integration.id));
}

/**
 * Resolves runtime credentials for an integration, performing a PostgreSQL
 * row-locked (`SELECT ... FOR UPDATE`) Allegro OAuth2 token refresh when the
 * stored access token is expiring soon or `forceRefresh` is requested.
 */
export async function resolveFreshIntegrationRuntimeCredentials(
  db: DbClient,
  vault: CredentialVault,
  integration: IntegrationCredentialSource,
  options: ResolveFreshCredentialsOptions = {},
): Promise<Record<string, unknown>> {
  const initialResolved = resolveIntegrationRuntimeCredentials(
    vault,
    integration,
  );

  if (integration.provider.trim().toUpperCase() !== "ALLEGRO") {
    return initialResolved;
  }

  const tokenExpiresAt = readTokenExpiresAt(initialResolved["tokenExpiresAt"]);
  const needsRefresh =
    options.forceRefresh === true || isAllegroTokenExpiringSoon(tokenExpiresAt);

  if (!needsRefresh) {
    return initialResolved;
  }

  const env = loadEnv();
  const initialRefreshToken = readOptionalNonEmptyString(
    initialResolved["refreshToken"],
  );
  const initialClientId =
    readOptionalNonEmptyString(initialResolved["clientId"]) ??
    options.clientId ??
    env.ALLEGRO_CLIENT_ID;
  const initialClientSecret =
    readOptionalNonEmptyString(initialResolved["clientSecret"]) ??
    options.clientSecret ??
    env.ALLEGRO_CLIENT_SECRET;

  if (!initialRefreshToken || !initialClientId || !initialClientSecret) {
    if (options.forceRefresh) {
      const msg =
        "Allegro access token expired or was rejected, and automatic refresh is not configured. Reconnect Allegro.";
      await markIntegrationAuthError(db, integration, msg, false);
      throw ApplicationFailure.nonRetryable(msg, "AllegroAuthExpiredError");
    }
    return initialResolved;
  }

  try {
    const outcome = await refreshOAuthCredentialsLocked({
      db,
      integrationId: integration.id,
      initialAccessToken: readOptionalNonEmptyString(
        initialResolved["accessToken"],
      ),
      forceRefresh: options.forceRefresh,
      decrypt: (encrypted) => vault.decrypt(encrypted),
      encrypt: (raw) => vault.encrypt(raw),
      isExpiringSoon: (decrypted) =>
        isAllegroTokenExpiringSoon(
          readTokenExpiresAt(decrypted["tokenExpiresAt"]),
        ),
      refresh: async (latestDecrypted, latestConfig) => {
        const latestResolved = attachRuntimeFields(latestDecrypted, {
          ...integration,
          config: latestConfig,
        });
        const refreshToken = readOptionalNonEmptyString(
          latestResolved["refreshToken"],
        );
        const clientId =
          readOptionalNonEmptyString(latestResolved["clientId"]) ??
          options.clientId ??
          env.ALLEGRO_CLIENT_ID;
        const clientSecret =
          readOptionalNonEmptyString(latestResolved["clientSecret"]) ??
          options.clientSecret ??
          env.ALLEGRO_CLIENT_SECRET;

        if (!refreshToken || !clientId || !clientSecret) {
          return null;
        }

        return refreshAllegroOAuthToken({
          clientId,
          clientSecret,
          refreshToken,
          authBaseUrl: resolveAllegroAuthBaseUrl(
            readOptionalNonEmptyString(latestResolved["baseUrl"]),
          ),
          fetcher: options.fetcher,
        });
      },
    });

    if (!outcome) {
      throw ApplicationFailure.nonRetryable(
        `Integration '${integration.id}' not found.`,
        "IntegrationNotFoundError",
      );
    }

    return attachRuntimeFields(outcome.decrypted, {
      ...integration,
      config: outcome.config,
    });
  } catch (err: unknown) {
    if (err instanceof AllegroOAuthTokenError && err.isInvalidGrant) {
      await markIntegrationAuthError(db, integration, err.message, true);
      throw ApplicationFailure.nonRetryable(
        err.message,
        "AllegroAuthExpiredError",
      );
    }
    throw err;
  }
}

/**
 * Executes an adapter call with automatic Allegro OAuth2 token refresh and
 * proper separation of HTTP 401 (authentication) vs HTTP 403 (authorization).
 */
export async function withFreshIntegrationCredentials<T>(
  db: DbClient,
  vault: CredentialVault,
  integration: IntegrationCredentialSource,
  fn: (credentials: Record<string, unknown>) => Promise<T>,
  options: ResolveFreshCredentialsOptions = {},
): Promise<T> {
  const credentials = await resolveFreshIntegrationRuntimeCredentials(
    db,
    vault,
    integration,
    options,
  );

  try {
    return await fn(credentials);
  } catch (err: unknown) {
    if (err instanceof SchemaValidationError) {
      throw ApplicationFailure.nonRetryable(
        err.message,
        "SchemaValidationError",
      );
    }

    if (err instanceof AllegroAuthorizationError) {
      throw ApplicationFailure.nonRetryable(
        err.message,
        "AllegroAuthorizationError",
      );
    }

    if (err instanceof AllegroAuthenticationError) {
      const refreshed = await resolveFreshIntegrationRuntimeCredentials(
        db,
        vault,
        integration,
        { ...options, forceRefresh: true },
      );

      try {
        return await fn(refreshed);
      } catch (retryErr: unknown) {
        if (retryErr instanceof SchemaValidationError) {
          throw ApplicationFailure.nonRetryable(
            retryErr.message,
            "SchemaValidationError",
          );
        }
        if (retryErr instanceof AllegroAuthenticationError) {
          await markIntegrationAuthError(
            db,
            integration,
            retryErr.message,
            false,
          );
          throw ApplicationFailure.nonRetryable(
            retryErr.message,
            "AllegroAuthenticationError",
          );
        }
        if (retryErr instanceof AllegroAuthorizationError) {
          throw ApplicationFailure.nonRetryable(
            retryErr.message,
            "AllegroAuthorizationError",
          );
        }
        throw retryErr;
      }
    }

    throw err;
  }
}
