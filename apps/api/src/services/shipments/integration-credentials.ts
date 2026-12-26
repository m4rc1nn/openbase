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
  type IntegrationPlugin,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";

export interface IntegrationCredentialSource {
  readonly id: string;
  readonly provider: string;
  readonly encryptedCredentials: EncryptedCredentialsDto;
  readonly config?: IntegrationConfig | null;
}

export interface ProviderOAuthEnvConfig {
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function applyResolvedBaseUrl(
  plugin: IntegrationPlugin | undefined,
  provider: string,
  decrypted: Record<string, unknown>,
  config?: IntegrationConfig | null,
): Record<string, unknown> {
  const resolvedBaseUrl =
    plugin?.resolveBaseUrl?.(decrypted, config) ??
    resolveIntegrationBaseUrl(provider, decrypted, config ?? undefined);
  if (resolvedBaseUrl) {
    decrypted["baseUrl"] = resolvedBaseUrl;
  }
  return decrypted;
}

/**
 * Decrypts integration credentials and refreshes expiring OAuth2 tokens
 * under a PostgreSQL `SELECT ... FOR UPDATE` lock using the registered plugin.
 */
export async function resolveFreshIntegrationCredentials(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry?: IntegrationRegistry;
  readonly integration: IntegrationCredentialSource;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly forceRefresh?: boolean;
  readonly fetcher?: typeof fetch;
}): Promise<Record<string, unknown>> {
  const {
    db,
    getVault,
    registry = defaultRegistry,
    integration,
    env = {},
    forceRefresh = false,
    fetcher,
  } = params;

  const vault = getVault();
  const plugin = registry.getPlugin(integration.provider);
  const initialDecrypted = applyResolvedBaseUrl(
    plugin,
    integration.provider,
    vault.decrypt(integration.encryptedCredentials),
    integration.config,
  );

  const oauth = plugin?.oauth;
  if (!oauth) {
    return initialDecrypted;
  }

  if (!forceRefresh && !oauth.isTokenExpiringSoon(initialDecrypted)) {
    return initialDecrypted;
  }

  const initialRefreshToken = readOptionalString(
    initialDecrypted["refreshToken"],
  );
  const initialApp = oauth.resolveClientCredentials({
    storedClientId: readOptionalString(initialDecrypted["clientId"]),
    storedClientSecret: readOptionalString(initialDecrypted["clientSecret"]),
    env,
  });

  if (!initialRefreshToken || !initialApp) {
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
      isExpiringSoon: (decrypted) => oauth.isTokenExpiringSoon(decrypted),
      refresh: async (latestDecrypted, latestConfig) => {
        const refreshToken = readOptionalString(
          latestDecrypted["refreshToken"],
        );
        const app = oauth.resolveClientCredentials({
          storedClientId: readOptionalString(latestDecrypted["clientId"]),
          storedClientSecret: readOptionalString(
            latestDecrypted["clientSecret"],
          ),
          env,
        });
        if (!refreshToken || !app) {
          return null;
        }
        return oauth.refreshAccessToken({
          refreshToken,
          clientId: app.clientId,
          clientSecret: app.clientSecret,
          sandbox: latestConfig.sandbox === true,
          fetcher,
        });
      },
    });

    if (!outcome) {
      return initialDecrypted;
    }

    return applyResolvedBaseUrl(
      plugin,
      integration.provider,
      outcome.decrypted,
      outcome.config,
    );
  } catch (err: unknown) {
    if (oauth.isInvalidGrantError(err)) {
      const baseConfig = integration.config ?? {};
      const message = err instanceof Error ? err.message : String(err);
      await db
        .update(integrations)
        .set({
          status: "ERROR",
          config: {
            ...baseConfig,
            hasRefreshToken: false,
            authError: message,
          },
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, integration.id));
    }
    throw err;
  }
}
