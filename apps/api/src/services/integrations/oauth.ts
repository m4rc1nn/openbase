import { randomBytes } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  oauthNonces,
  type DbClient,
} from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import type { AuthContext } from "@openbase/authorization";
import {
  IntegrationType,
  type IntegrationConfig,
  type OAuthConfigResponse,
  type OAuthExchangeRequest,
  type OAuthExchangeResponse,
  type OAuthStartRequest,
  type OAuthStartResponse,
  type ProviderManifest,
} from "@openbase/contracts";
import {
  isRecord,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { toIntegrationDto } from "./parent-binding";
import { enqueueInitialMarketplaceSyncsInTx } from "./sync-runs";

export interface ProviderOAuthOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stateSecret?: string;
  readonly fetcher?: typeof fetch;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

interface EncryptedEnvelope {
  readonly ciphertext: string;
  readonly iv: string;
  readonly tag: string;
}

interface OAuthStatePayload {
  readonly provider: string;
  readonly accountId: string;
  readonly integrationId: string | null;
  readonly name: string;
  readonly sandbox: boolean;
  readonly redirectUri: string;
  readonly encryptedClientApp?: EncryptedEnvelope;
  readonly exp: number;
  readonly nonce: string;
}

function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["ciphertext"] === "string" &&
    typeof value["iv"] === "string" &&
    typeof value["tag"] === "string"
  );
}

function encodeOAuthState(
  vault: CredentialVault,
  payload: Omit<OAuthStatePayload, "nonce">,
): string {
  const nonce = randomBytes(16).toString("hex");
  const encrypted = vault.encrypt({
    provider: payload.provider,
    accountId: payload.accountId,
    integrationId: payload.integrationId,
    name: payload.name,
    sandbox: payload.sandbox,
    redirectUri: payload.redirectUri,
    ...(payload.encryptedClientApp
      ? { encryptedClientApp: payload.encryptedClientApp }
      : {}),
    exp: payload.exp,
    nonce,
  });
  return Buffer.from(JSON.stringify(encrypted), "utf8").toString("base64url");
}

function parseOAuthStatePayload(
  raw: Record<string, unknown>,
): OAuthStatePayload | null {
  const provider = raw["provider"];
  const accountId = raw["accountId"];
  const integrationId = raw["integrationId"];
  const name = raw["name"];
  const sandbox = raw["sandbox"];
  const redirectUri = raw["redirectUri"];
  const exp = raw["exp"];
  const nonce = raw["nonce"];
  const encryptedClientApp = raw["encryptedClientApp"];

  if (
    typeof provider !== "string" ||
    provider.trim().length === 0 ||
    typeof accountId !== "string" ||
    !(integrationId === null || typeof integrationId === "string") ||
    typeof name !== "string" ||
    typeof sandbox !== "boolean" ||
    typeof redirectUri !== "string" ||
    typeof exp !== "number" ||
    !Number.isFinite(exp) ||
    typeof nonce !== "string" ||
    nonce.length === 0
  ) {
    return null;
  }
  if (
    encryptedClientApp !== undefined &&
    !isEncryptedEnvelope(encryptedClientApp)
  ) {
    return null;
  }

  return {
    provider: provider.trim().toUpperCase(),
    accountId,
    integrationId,
    name,
    sandbox,
    redirectUri,
    ...(encryptedClientApp ? { encryptedClientApp } : {}),
    exp,
    nonce,
  };
}

async function consumeOAuthState(params: {
  readonly db: DbClient;
  readonly stateVault: CredentialVault;
  readonly stateToken: string;
  readonly expectedProvider: string;
  readonly expectedAccountId: string;
}): Promise<OAuthStatePayload> {
  const { db, stateVault, stateToken, expectedProvider, expectedAccountId } =
    params;

  let envelope: unknown;
  try {
    const decoded = Buffer.from(stateToken, "base64url").toString("utf8");
    envelope = JSON.parse(decoded);
  } catch {
    throw new UnprocessableEntityError(
      "OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  if (!isEncryptedEnvelope(envelope)) {
    throw new UnprocessableEntityError(
      "OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  let decrypted: Record<string, unknown>;
  try {
    decrypted = stateVault.decrypt(envelope);
  } catch {
    throw new UnprocessableEntityError(
      "OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  const payload = parseOAuthStatePayload(decrypted);
  if (!payload) {
    throw new UnprocessableEntityError(
      "OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  if (payload.provider !== expectedProvider) {
    throw new UnprocessableEntityError(
      `OAuth2 state does not match provider '${expectedProvider}'.`,
    );
  }
  if (payload.accountId !== expectedAccountId) {
    throw new UnprocessableEntityError(
      "OAuth2 state does not match the authenticated account.",
    );
  }

  const now = new Date();
  if (payload.exp < now.getTime()) {
    throw new UnprocessableEntityError(
      "OAuth2 authorization session expired. Please try connecting again.",
    );
  }

  await db.delete(oauthNonces).where(lt(oauthNonces.expiresAt, now));

  const [insertedNonce] = await db
    .insert(oauthNonces)
    .values({
      nonce: payload.nonce,
      provider: payload.provider,
      expiresAt: new Date(payload.exp),
    })
    .onConflictDoNothing({ target: oauthNonces.nonce })
    .returning({ nonce: oauthNonces.nonce });

  if (!insertedNonce) {
    throw new UnprocessableEntityError(
      "OAuth2 state nonce has already been used. Restart authorization.",
    );
  }

  return payload;
}

export function buildOAuthConfigMeta(
  credentials: Readonly<Record<string, unknown>>,
  existingConfig: IntegrationConfig = {},
): IntegrationConfig {
  const hasRefresh =
    typeof credentials["refreshToken"] === "string" &&
    credentials["refreshToken"].trim().length > 0;
  const rawExpires = credentials["tokenExpiresAt"];
  let tokenExpiresAt: string | undefined;
  if (typeof rawExpires === "number" && Number.isFinite(rawExpires)) {
    tokenExpiresAt = new Date(rawExpires).toISOString();
  } else if (typeof rawExpires === "string" && rawExpires.trim().length > 0) {
    tokenExpiresAt = rawExpires.trim();
  }

  return {
    ...existingConfig,
    authMode: hasRefresh ? "oauth" : "manual",
    hasRefreshToken: hasRefresh,
    ...(tokenExpiresAt ? { tokenExpiresAt } : {}),
    authError: null,
  };
}

export function listProviderManifestsOperation(
  registry: IntegrationRegistry,
  env: Readonly<Record<string, string | undefined>>,
): ProviderManifest[] {
  return registry.listPlugins().map((plugin) => {
    if (!plugin.oauth) {
      return plugin.manifest;
    }
    return {
      ...plugin.manifest,
      auth: {
        ...plugin.manifest.auth,
        oauthConfigured: plugin.oauth.isConfigured(env),
        defaultRedirectUri: plugin.oauth.getDefaultRedirectUri(env),
      },
    };
  });
}

export function getProviderOAuthConfigOperation(
  registry: IntegrationRegistry,
  env: Readonly<Record<string, string | undefined>>,
  provider: string,
): OAuthConfigResponse {
  const plugin = registry.getPlugin(provider);
  if (!plugin?.oauth) {
    throw new UnprocessableEntityError(
      `Provider '${provider.trim().toUpperCase()}' does not support OAuth2.`,
    );
  }
  return {
    configured: plugin.oauth.isConfigured(env),
    defaultRedirectUri: plugin.oauth.getDefaultRedirectUri(env),
  };
}

export async function startProviderOAuthOperation(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly oauthOptions: ProviderOAuthOptions;
  readonly auth: AuthContext;
  readonly provider: string;
  readonly input: OAuthStartRequest;
}): Promise<OAuthStartResponse> {
  const { db, getVault, registry, oauthOptions, auth, provider, input } =
    params;
  const plugin = registry.getPlugin(provider);
  const oauth = plugin?.oauth;
  if (!plugin || !oauth) {
    throw new UnprocessableEntityError(
      `Provider '${provider.trim().toUpperCase()}' does not support OAuth2.`,
    );
  }

  const env = oauthOptions.env ?? {};
  const redirectUri =
    input.redirectUri?.trim() || oauth.getDefaultRedirectUri(env)?.trim();
  if (!redirectUri) {
    throw new UnprocessableEntityError(
      `${plugin.manifest.displayName} OAuth2 redirect URI is required.`,
    );
  }

  let resolvedName = input.name?.trim() || plugin.manifest.displayName;
  let resolvedSandbox = Boolean(input.sandbox);
  let resolvedIntegrationId: string | null = null;
  let storedClientId: string | undefined;
  let storedClientSecret: string | undefined;

  if (input.integrationId) {
    const [existing] = await db
      .select({
        id: integrations.id,
        name: integrations.name,
        provider: integrations.provider,
        config: integrations.config,
        encryptedCredentials: integrations.encryptedCredentials,
      })
      .from(integrations)
      .where(
        and(
          eq(integrations.id, input.integrationId),
          eq(integrations.accountId, auth.accountId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError(
        `Integration '${input.integrationId}' was not found.`,
      );
    }
    if (existing.provider.toUpperCase() !== plugin.manifest.id.toUpperCase()) {
      throw new UnprocessableEntityError(
        `Integration '${input.integrationId}' is not a ${plugin.manifest.id} integration.`,
      );
    }

    resolvedIntegrationId = existing.id;
    resolvedName = input.name?.trim() || existing.name;
    if (input.sandbox === undefined) {
      resolvedSandbox = existing.config.sandbox === true;
    }
    const prevDecrypted = getVault().decrypt(existing.encryptedCredentials);
    if (typeof prevDecrypted["clientId"] === "string") {
      storedClientId = prevDecrypted["clientId"].trim() || undefined;
    }
    if (typeof prevDecrypted["clientSecret"] === "string") {
      storedClientSecret = prevDecrypted["clientSecret"].trim() || undefined;
    }
  }

  const resolvedApp = oauth.resolveClientCredentials({
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    storedClientId,
    storedClientSecret,
    env,
  });
  if (!resolvedApp) {
    throw new UnprocessableEntityError(
      `${plugin.manifest.displayName} Client ID and Client Secret are required.`,
    );
  }

  const usedNonEnvClientApp = Boolean(
    input.clientId?.trim() ||
    input.clientSecret?.trim() ||
    storedClientId ||
    storedClientSecret,
  );
  const encryptedClientApp = usedNonEnvClientApp
    ? getVault().encrypt({
        clientId: resolvedApp.clientId,
        clientSecret: resolvedApp.clientSecret,
      })
    : undefined;

  const stateVault = oauthOptions.stateSecret
    ? new CredentialVault(oauthOptions.stateSecret)
    : getVault();
  const state = encodeOAuthState(stateVault, {
    provider: plugin.manifest.id.toUpperCase(),
    accountId: auth.accountId,
    integrationId: resolvedIntegrationId,
    name: resolvedName,
    sandbox: resolvedSandbox,
    redirectUri,
    ...(encryptedClientApp ? { encryptedClientApp } : {}),
    exp: Date.now() + OAUTH_STATE_TTL_MS,
  });

  const authorizeUrl = oauth.buildAuthorizeUrl({
    clientId: resolvedApp.clientId,
    redirectUri,
    state,
    sandbox: resolvedSandbox,
  });

  return { authorizeUrl, redirectUri };
}

export async function exchangeProviderOAuthOperation(params: {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly oauthOptions: ProviderOAuthOptions;
  readonly auth: AuthContext;
  readonly provider: string;
  readonly input: OAuthExchangeRequest;
}): Promise<OAuthExchangeResponse> {
  const { db, getVault, registry, oauthOptions, auth, provider, input } =
    params;
  const plugin = registry.getPlugin(provider);
  const oauth = plugin?.oauth;
  if (!plugin || !oauth) {
    throw new UnprocessableEntityError(
      `Provider '${provider.trim().toUpperCase()}' does not support OAuth2.`,
    );
  }

  const expectedProviderId = plugin.manifest.id.toUpperCase();
  const stateVault = oauthOptions.stateSecret
    ? new CredentialVault(oauthOptions.stateSecret)
    : getVault();
  const state = await consumeOAuthState({
    db,
    stateVault,
    stateToken: input.state,
    expectedProvider: expectedProviderId,
    expectedAccountId: auth.accountId,
  });

  const vault = getVault();
  let overrideClientId: string | undefined;
  let overrideClientSecret: string | undefined;
  let persistClientApp = false;

  if (state.encryptedClientApp) {
    const decryptedApp = vault.decrypt(state.encryptedClientApp);
    if (
      typeof decryptedApp["clientId"] === "string" &&
      typeof decryptedApp["clientSecret"] === "string"
    ) {
      overrideClientId = decryptedApp["clientId"].trim();
      overrideClientSecret = decryptedApp["clientSecret"].trim();
      persistClientApp = true;
    }
  }

  const resolvedApp = oauth.resolveClientCredentials({
    clientId: overrideClientId,
    clientSecret: overrideClientSecret,
    env: oauthOptions.env ?? {},
  });
  if (!resolvedApp) {
    throw new UnprocessableEntityError(
      `${plugin.manifest.displayName} Client ID and Client Secret are required.`,
    );
  }

  let tokenResult;
  try {
    tokenResult = await oauth.exchangeAuthorizationCode({
      code: input.code,
      redirectUri: state.redirectUri,
      clientId: resolvedApp.clientId,
      clientSecret: resolvedApp.clientSecret,
      sandbox: state.sandbox,
      fetcher: oauthOptions.fetcher,
    });
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new UnprocessableEntityError(
      `${plugin.manifest.displayName} token exchange failed: ${detail}`,
    );
  }

  const resolvedBaseUrl = plugin.resolveBaseUrl?.(
    {},
    { sandbox: state.sandbox },
  );

  if (state.integrationId) {
    const integrationId = state.integrationId;
    const updatedRow = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, integrationId),
            eq(integrations.accountId, auth.accountId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundError(
          `Integration '${integrationId}' was not found.`,
        );
      }

      const prevDecrypted = vault.decrypt(existing.encryptedCredentials);
      const nextCredentials: Record<string, unknown> = {
        ...prevDecrypted,
        accessToken: tokenResult.accessToken,
        ...(tokenResult.refreshToken
          ? { refreshToken: tokenResult.refreshToken }
          : {}),
        ...(persistClientApp
          ? {
              clientId: resolvedApp.clientId,
              clientSecret: resolvedApp.clientSecret,
            }
          : {}),
        tokenExpiresAt: tokenResult.expiresAt,
        ...(resolvedBaseUrl ? { baseUrl: resolvedBaseUrl } : {}),
      };
      const encrypted = vault.encrypt(nextCredentials);
      const nextConfig = buildOAuthConfigMeta(nextCredentials, {
        ...existing.config,
        sandbox: state.sandbox,
      });

      const [row] = await tx
        .update(integrations)
        .set({
          name: state.name,
          status: "ACTIVE",
          encryptedCredentials: encrypted,
          config: nextConfig,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(integrations.id, integrationId),
            eq(integrations.accountId, auth.accountId),
          ),
        )
        .returning({
          id: integrations.id,
          accountId: integrations.accountId,
          parentIntegrationId: integrations.parentIntegrationId,
          name: integrations.name,
          type: integrations.type,
          provider: integrations.provider,
          status: integrations.status,
          config: integrations.config,
          lastSyncAt: integrations.lastSyncAt,
          createdAt: integrations.createdAt,
          updatedAt: integrations.updatedAt,
        });

      if (!row) {
        throw new NotFoundError(
          `Integration '${integrationId}' was not found.`,
        );
      }

      await tx.insert(auditLogs).values({
        accountId: auth.accountId,
        actorId: auth.actorId,
        actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
        action: "INTEGRATION_UPDATED",
        resource: "integration",
        resourceId: row.id,
        changes: {
          name: row.name,
          status: row.status,
          credentialsRotated: true,
          oauthReconnected: true,
        },
      });

      return row;
    });

    return {
      integration: toIntegrationDto(updatedRow),
      mode: "reconnected",
    };
  }

  const nextCredentials: Record<string, unknown> = {
    accessToken: tokenResult.accessToken,
    ...(tokenResult.refreshToken
      ? { refreshToken: tokenResult.refreshToken }
      : {}),
    ...(persistClientApp
      ? {
          clientId: resolvedApp.clientId,
          clientSecret: resolvedApp.clientSecret,
        }
      : {}),
    tokenExpiresAt: tokenResult.expiresAt,
    ...(resolvedBaseUrl ? { baseUrl: resolvedBaseUrl } : {}),
  };
  const encrypted = vault.encrypt(nextCredentials);
  const nextConfig = buildOAuthConfigMeta(nextCredentials, {
    sandbox: state.sandbox,
  });

  const createdRow = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(integrations)
      .values({
        accountId: auth.accountId,
        name: state.name,
        type: plugin.manifest.type,
        provider: expectedProviderId,
        status: "ACTIVE",
        encryptedCredentials: encrypted,
        config: nextConfig,
      })
      .returning({
        id: integrations.id,
        accountId: integrations.accountId,
        parentIntegrationId: integrations.parentIntegrationId,
        name: integrations.name,
        type: integrations.type,
        provider: integrations.provider,
        status: integrations.status,
        config: integrations.config,
        lastSyncAt: integrations.lastSyncAt,
        createdAt: integrations.createdAt,
        updatedAt: integrations.updatedAt,
      });

    if (!inserted) {
      throw new Error(`Failed to create ${expectedProviderId} integration.`);
    }

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "INTEGRATION_CREATED",
      resource: "integration",
      resourceId: inserted.id,
      changes: {
        name: inserted.name,
        type: inserted.type,
        provider: inserted.provider,
        oauthConnected: true,
      },
    });

    if (plugin.manifest.type === IntegrationType.MARKETPLACE) {
      await enqueueInitialMarketplaceSyncsInTx(tx, auth.accountId, inserted.id);
    }

    return inserted;
  });

  return {
    integration: toIntegrationDto(createdRow),
    mode: "created",
  };
}
