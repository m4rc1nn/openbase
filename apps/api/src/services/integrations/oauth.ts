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
  type OAuth2ProviderCapability,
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
  readonly actorId: string;
  readonly integrationId: string | null;
  readonly name: string;
  readonly sandbox: boolean;
  readonly redirectUri: string;
  readonly encryptedClientApp?: EncryptedEnvelope;
  readonly exp: number;
  readonly nonce: string;
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1"
  );
}

function validateCallbackUrlBase(
  rawUrl: string,
  isProduction: boolean,
  label: string,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnprocessableEntityError(
      `${label} must be a valid absolute HTTP(S) URL.`,
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UnprocessableEntityError(
      `${label} must use the HTTP or HTTPS protocol.`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new UnprocessableEntityError(
      `${label} must not contain embedded credentials.`,
    );
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new UnprocessableEntityError(
      `${label} must not include a query string or fragment.`,
    );
  }
  if (
    (isProduction || !isLoopbackHost(parsed.hostname)) &&
    parsed.protocol !== "https:"
  ) {
    throw new UnprocessableEntityError(
      `${label} must use HTTPS outside local development.`,
    );
  }
  return parsed;
}

function normalizeCallbackUrl(parsed: URL): string {
  const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
  return `${parsed.origin}${normalizedPath}`;
}

function buildExpectedCallbackPath(providerId: string): string {
  return `/integrations/${encodeURIComponent(providerId.toLowerCase())}/callback`;
}

function resolveDefaultRedirectUri(params: {
  readonly providerId: string;
  readonly oauth: OAuth2ProviderCapability;
  readonly env: Readonly<Record<string, string | undefined>>;
}): string | null {
  const configured = params.oauth.getDefaultRedirectUri(params.env)?.trim();
  if (configured) {
    return configured;
  }
  const publicUrl = params.env["OPENBASE_PUBLIC_URL"]?.trim();
  if (!publicUrl) {
    return null;
  }
  try {
    const parsed = new URL(publicUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const basePath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin}${basePath}${buildExpectedCallbackPath(params.providerId)}`;
  } catch {
    return null;
  }
}

function resolveAndValidateOAuthRedirectUri(params: {
  readonly providerId: string;
  readonly displayName: string;
  readonly oauth: OAuth2ProviderCapability;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clientRedirectUri?: string;
}): string {
  const { providerId, displayName, oauth, env, clientRedirectUri } = params;
  const isProduction =
    (env["NODE_ENV"] ?? process.env.NODE_ENV) === "production";
  const expectedPath = buildExpectedCallbackPath(providerId);
  const trimmedClient = clientRedirectUri?.trim();

  const serverConfigured = oauth.getDefaultRedirectUri(env)?.trim();
  if (serverConfigured) {
    const serverNormalized = normalizeCallbackUrl(
      validateCallbackUrlBase(
        serverConfigured,
        isProduction,
        `${displayName} OAuth2 redirect URI`,
      ),
    );
    if (trimmedClient) {
      const clientNormalized = normalizeCallbackUrl(
        validateCallbackUrlBase(
          trimmedClient,
          isProduction,
          `${displayName} OAuth2 redirect URI`,
        ),
      );
      if (clientNormalized !== serverNormalized) {
        throw new UnprocessableEntityError(
          `${displayName} OAuth2 redirect URI does not match the server-configured callback URI.`,
        );
      }
    }
    return serverNormalized;
  }

  const publicUrl = env["OPENBASE_PUBLIC_URL"]?.trim();
  if (publicUrl) {
    const baseParsed = validateCallbackUrlBase(
      publicUrl,
      isProduction,
      "OPENBASE_PUBLIC_URL",
    );
    const derivedNormalized = `${baseParsed.origin}${baseParsed.pathname.replace(/\/+$/, "")}${expectedPath}`;
    if (trimmedClient) {
      const clientNormalized = normalizeCallbackUrl(
        validateCallbackUrlBase(
          trimmedClient,
          isProduction,
          `${displayName} OAuth2 redirect URI`,
        ),
      );
      if (clientNormalized !== derivedNormalized) {
        throw new UnprocessableEntityError(
          `${displayName} OAuth2 redirect URI does not match the server-configured OPENBASE_PUBLIC_URL callback URI.`,
        );
      }
    }
    return derivedNormalized;
  }

  if (isProduction) {
    throw new UnprocessableEntityError(
      "Server-side OAuth2 redirect URI or OPENBASE_PUBLIC_URL must be configured in production.",
    );
  }

  if (!trimmedClient) {
    throw new UnprocessableEntityError(
      `${displayName} OAuth2 redirect URI is required.`,
    );
  }

  const clientParsed = validateCallbackUrlBase(
    trimmedClient,
    isProduction,
    `${displayName} OAuth2 redirect URI`,
  );
  if (!isLoopbackHost(clientParsed.hostname)) {
    throw new UnprocessableEntityError(
      `Configure a server-side OAuth2 redirect URI or OPENBASE_PUBLIC_URL for non-local callback hosts.`,
    );
  }
  const normalizedClientPath = clientParsed.pathname.replace(/\/+$/, "");
  if (normalizedClientPath.toLowerCase() !== expectedPath.toLowerCase()) {
    throw new UnprocessableEntityError(
      `${displayName} OAuth2 redirect URI must point to '${expectedPath}'.`,
    );
  }
  return `${clientParsed.origin}${expectedPath}`;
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
    actorId: payload.actorId,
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
  const actorId = raw["actorId"];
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
    typeof actorId !== "string" ||
    actorId.trim().length === 0 ||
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
    actorId: actorId.trim(),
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
  readonly expectedActorId: string;
  readonly oauth: OAuth2ProviderCapability;
  readonly displayName: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clientRedirectUri?: string;
}): Promise<OAuthStatePayload> {
  const {
    db,
    stateVault,
    stateToken,
    expectedProvider,
    expectedAccountId,
    expectedActorId,
    oauth,
    displayName,
    env,
    clientRedirectUri,
  } = params;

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
  if (payload.actorId !== expectedActorId) {
    throw new UnprocessableEntityError(
      "OAuth2 state does not match the authenticated user.",
    );
  }

  const now = new Date();
  if (payload.exp < now.getTime()) {
    throw new UnprocessableEntityError(
      "OAuth2 authorization session expired. Please try connecting again.",
    );
  }

  const validatedStateRedirectUri = resolveAndValidateOAuthRedirectUri({
    providerId: expectedProvider,
    displayName,
    oauth,
    env,
    clientRedirectUri: payload.redirectUri,
  });
  if (validatedStateRedirectUri !== payload.redirectUri) {
    throw new UnprocessableEntityError(
      "OAuth2 callback URI does not match the authorization session.",
    );
  }

  const trimmedClientRedirect = clientRedirectUri?.trim();
  if (trimmedClientRedirect) {
    const isProduction =
      (env["NODE_ENV"] ?? process.env.NODE_ENV) === "production";
    const normalizedClientRedirect = normalizeCallbackUrl(
      validateCallbackUrlBase(
        trimmedClientRedirect,
        isProduction,
        `${displayName} OAuth2 redirect URI`,
      ),
    );
    if (normalizedClientRedirect !== payload.redirectUri) {
      throw new UnprocessableEntityError(
        "OAuth2 callback URI does not match the authorization session.",
      );
    }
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
        defaultRedirectUri: resolveDefaultRedirectUri({
          providerId: plugin.manifest.id,
          oauth: plugin.oauth,
          env,
        }),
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
    defaultRedirectUri: resolveDefaultRedirectUri({
      providerId: plugin.manifest.id,
      oauth: plugin.oauth,
      env,
    }),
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
  const redirectUri = resolveAndValidateOAuthRedirectUri({
    providerId: plugin.manifest.id,
    displayName: plugin.manifest.displayName,
    oauth,
    env,
    clientRedirectUri: input.redirectUri,
  });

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
    actorId: auth.actorId,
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
    expectedActorId: auth.actorId,
    oauth,
    displayName: plugin.manifest.displayName,
    env: oauthOptions.env ?? {},
    clientRedirectUri: input.redirectUri,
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
