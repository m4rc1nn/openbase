import { ApplicationFailure } from "@temporalio/activity";
import {
  resolveIntegrationBaseUrl,
  type EncryptedCredentialsDto,
  type IntegrationConfig,
} from "@openbase/contracts";
import {
  eq,
  integrations,
  refreshOAuthCredentialsLocked,
  type DbClient,
} from "@openbase/database";
import {
  defaultRegistry,
  IntegrationAuthenticationError,
  IntegrationAuthorizationError,
  isRecord,
  SchemaValidationError,
  type IntegrationPlugin,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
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
  readonly registry?: IntegrationRegistry;
  readonly forceRefresh?: boolean;
  readonly fetcher?: typeof fetch;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function attachRuntimeFields(
  plugin: IntegrationPlugin | undefined,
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

  const config: IntegrationConfig | undefined = isRecord(integration.config)
    ? integration.config
    : undefined;
  const resolvedBaseUrl =
    plugin?.resolveBaseUrl?.(result, config) ??
    resolveIntegrationBaseUrl(integration.provider, result, config);
  if (resolvedBaseUrl) {
    result.baseUrl = resolvedBaseUrl;
  }

  if (plugin?.enrichRuntimeCredentials) {
    return {
      ...result,
      ...plugin.enrichRuntimeCredentials(result, config),
    };
  }

  return result;
}

export function resolveIntegrationRuntimeCredentials(
  vault: CredentialVault,
  integration: IntegrationCredentialSource,
  registry: IntegrationRegistry = defaultRegistry,
): Record<string, unknown> {
  const plugin = registry.getPlugin(integration.provider);
  const decrypted = vault.decrypt(integration.encryptedCredentials);
  return attachRuntimeFields(plugin, decrypted, integration);
}

function readOptionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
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

function buildOAuthEnv(
  options: ResolveFreshCredentialsOptions,
): Readonly<Record<string, string | undefined>> {
  const processEnv = loadEnv();
  return {
    ALLEGRO_CLIENT_ID: options.clientId ?? processEnv.ALLEGRO_CLIENT_ID,
    ALLEGRO_CLIENT_SECRET:
      options.clientSecret ?? processEnv.ALLEGRO_CLIENT_SECRET,
    ...options.env,
  };
}

/**
 * Resolves runtime credentials for an integration, performing a PostgreSQL
 * row-locked (`SELECT ... FOR UPDATE`) OAuth2 token refresh when the stored
 * access token is expiring soon or `forceRefresh` is requested.
 */
export async function resolveFreshIntegrationRuntimeCredentials(
  db: DbClient,
  vault: CredentialVault,
  integration: IntegrationCredentialSource,
  options: ResolveFreshCredentialsOptions = {},
): Promise<Record<string, unknown>> {
  const registry = options.registry ?? defaultRegistry;
  const plugin = registry.getPlugin(integration.provider);
  const initialResolved = resolveIntegrationRuntimeCredentials(
    vault,
    integration,
    registry,
  );

  const oauth = plugin?.oauth;
  if (!oauth) {
    return initialResolved;
  }

  const needsRefresh =
    options.forceRefresh === true || oauth.isTokenExpiringSoon(initialResolved);

  if (!needsRefresh) {
    return initialResolved;
  }

  const oauthEnv = buildOAuthEnv(options);
  const initialRefreshToken = readOptionalNonEmptyString(
    initialResolved["refreshToken"],
  );
  const initialApp = oauth.resolveClientCredentials({
    storedClientId: readOptionalNonEmptyString(initialResolved["clientId"]),
    storedClientSecret: readOptionalNonEmptyString(
      initialResolved["clientSecret"],
    ),
    env: oauthEnv,
  });

  if (!initialRefreshToken || !initialApp) {
    if (options.forceRefresh) {
      const msg = `${plugin.manifest.displayName} access token expired or was rejected, and automatic refresh is not configured. Reconnect the integration.`;
      await markIntegrationAuthError(db, integration, msg, false);
      throw ApplicationFailure.nonRetryable(msg, "IntegrationAuthExpiredError");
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
      isExpiringSoon: (decrypted) => oauth.isTokenExpiringSoon(decrypted),
      refresh: async (latestDecrypted, latestConfig) => {
        const latestResolved = attachRuntimeFields(plugin, latestDecrypted, {
          ...integration,
          config: latestConfig,
        });
        const refreshToken = readOptionalNonEmptyString(
          latestResolved["refreshToken"],
        );
        const app = oauth.resolveClientCredentials({
          storedClientId: readOptionalNonEmptyString(
            latestResolved["clientId"],
          ),
          storedClientSecret: readOptionalNonEmptyString(
            latestResolved["clientSecret"],
          ),
          env: oauthEnv,
        });

        if (!refreshToken || !app) {
          return null;
        }

        return oauth.refreshAccessToken({
          refreshToken,
          clientId: app.clientId,
          clientSecret: app.clientSecret,
          sandbox: latestConfig.sandbox === true,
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

    return attachRuntimeFields(plugin, outcome.decrypted, {
      ...integration,
      config: outcome.config,
    });
  } catch (err: unknown) {
    if (oauth.isInvalidGrantError(err)) {
      const message = err instanceof Error ? err.message : String(err);
      await markIntegrationAuthError(db, integration, message, true);
      throw ApplicationFailure.nonRetryable(
        message,
        "IntegrationAuthExpiredError",
      );
    }
    throw err;
  }
}

/**
 * Executes an adapter call with automatic OAuth2 token refresh and proper
 * separation of HTTP 401 (authentication) vs HTTP 403 (authorization).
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

    if (err instanceof IntegrationAuthorizationError) {
      throw ApplicationFailure.nonRetryable(
        err.message,
        "IntegrationAuthorizationError",
      );
    }

    if (err instanceof IntegrationAuthenticationError) {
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
        if (retryErr instanceof IntegrationAuthenticationError) {
          await markIntegrationAuthError(
            db,
            integration,
            retryErr.message,
            false,
          );
          throw ApplicationFailure.nonRetryable(
            retryErr.message,
            "IntegrationAuthenticationError",
          );
        }
        if (retryErr instanceof IntegrationAuthorizationError) {
          throw ApplicationFailure.nonRetryable(
            retryErr.message,
            "IntegrationAuthorizationError",
          );
        }
        throw retryErr;
      }
    }

    throw err;
  }
}
