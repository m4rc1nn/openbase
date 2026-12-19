import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { auditLogs, integrations, type DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  IntegrationType,
  PROVIDER_BASE_URLS,
  type AllegroOAuthConfigResponse,
  type AllegroOAuthExchangeRequest,
  type AllegroOAuthExchangeResponse,
  type AllegroOAuthStartRequest,
  type AllegroOAuthStartResponse,
} from "@openbase/contracts";
import { isRecord } from "@openbase/integrations-core";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { toIntegrationDto } from "./parent-binding";
import { enqueueInitialMarketplaceSyncsInTx } from "./sync-runs";

export interface AllegroOAuthOptions {
  readonly allegroClientId?: string;
  readonly allegroClientSecret?: string;
  readonly allegroRedirectUri?: string;
  readonly stateSecret?: string;
  readonly fetcher?: typeof fetch;
}

const ALLEGRO_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_CONSUMED_OAUTH_NONCES = 1024;

interface AllegroOAuthStatePayload {
  readonly accountId: string;
  readonly integrationId: string | null;
  readonly name: string;
  readonly sandbox: boolean;
  readonly redirectUri: string;
  readonly encryptedClientApp?: {
    readonly ciphertext: string;
    readonly iv: string;
    readonly tag: string;
  };
  readonly exp: number;
  readonly nonce: string;
}

const consumedAllegroOAuthNonces = new Map<string, number>();

function pruneConsumedOAuthNonces(now: number): void {
  for (const [nonce, exp] of consumedAllegroOAuthNonces) {
    if (exp < now) {
      consumedAllegroOAuthNonces.delete(nonce);
    }
  }
  while (consumedAllegroOAuthNonces.size > MAX_CONSUMED_OAUTH_NONCES) {
    const oldest = consumedAllegroOAuthNonces.keys().next().value;
    if (typeof oldest !== "string") {
      break;
    }
    consumedAllegroOAuthNonces.delete(oldest);
  }
}

function resolveAllegroAuthBaseUrl(sandbox: boolean): string {
  return sandbox
    ? "https://allegro.pl.allegrosandbox.pl"
    : "https://allegro.pl";
}

function encodeAllegroOAuthState(
  vault: CredentialVault,
  payload: Omit<AllegroOAuthStatePayload, "nonce">,
): string {
  const nonce = randomBytes(12).toString("hex");
  const encrypted = vault.encrypt({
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

function isEncryptedEnvelope(
  value: unknown,
): value is { ciphertext: string; iv: string; tag: string } {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["ciphertext"] === "string" &&
    typeof value["iv"] === "string" &&
    typeof value["tag"] === "string"
  );
}

function parseAllegroOAuthStatePayload(
  raw: Record<string, unknown>,
): AllegroOAuthStatePayload | null {
  const accountId = raw["accountId"];
  const integrationId = raw["integrationId"];
  const name = raw["name"];
  const sandbox = raw["sandbox"];
  const redirectUri = raw["redirectUri"];
  const exp = raw["exp"];
  const nonce = raw["nonce"];
  const encryptedClientApp = raw["encryptedClientApp"];

  if (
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

function consumeAllegroOAuthState(
  vault: CredentialVault,
  stateToken: string,
  expectedAccountId: string,
): AllegroOAuthStatePayload {
  const now = Date.now();
  pruneConsumedOAuthNonces(now);

  let envelope: unknown;
  try {
    const decoded = Buffer.from(stateToken, "base64url").toString("utf8");
    envelope = JSON.parse(decoded);
  } catch {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  if (!isEncryptedEnvelope(envelope)) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  let decrypted: Record<string, unknown>;
  try {
    decrypted = vault.decrypt(envelope);
  } catch {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  const payload = parseAllegroOAuthStatePayload(decrypted);
  if (!payload) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }

  if (payload.accountId !== expectedAccountId) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 state does not match the authenticated account.",
    );
  }
  if (payload.exp < now) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session expired. Please try connecting again.",
    );
  }
  if (consumedAllegroOAuthNonces.has(payload.nonce)) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session was already used. Please try connecting again.",
    );
  }
  consumedAllegroOAuthNonces.set(payload.nonce, payload.exp);
  return payload;
}

export function buildAllegroConfigMeta(
  credentials: Readonly<Record<string, unknown>>,
  existingConfig: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const hasRefresh =
    typeof credentials["refreshToken"] === "string" &&
    credentials["refreshToken"].trim().length > 0;
  const rawExpires = credentials["tokenExpiresAt"];
  let tokenExpiresAt: string | null = null;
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

export function getAllegroOAuthConfigOperation(
  oauthOptions: AllegroOAuthOptions,
): AllegroOAuthConfigResponse {
  const configured = Boolean(
    oauthOptions.allegroClientId && oauthOptions.allegroClientSecret,
  );
  return {
    configured,
    defaultRedirectUri: oauthOptions.allegroRedirectUri ?? null,
  };
}

export async function startAllegroOAuthOperation(
  db: DbClient,
  getVault: () => CredentialVault,
  oauthOptions: AllegroOAuthOptions,
  auth: AuthContext,
  input: AllegroOAuthStartRequest,
): Promise<AllegroOAuthStartResponse> {
  const redirectUri =
    input.redirectUri?.trim() || oauthOptions.allegroRedirectUri?.trim();
  if (!redirectUri) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 redirect URI is required.",
    );
  }

  let resolvedName = input.name?.trim() || "Allegro";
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
    if (existing.provider !== CoreIntegrationProvider.ALLEGRO) {
      throw new UnprocessableEntityError(
        `Integration '${input.integrationId}' is not an ALLEGRO integration.`,
      );
    }

    resolvedIntegrationId = existing.id;
    resolvedName = input.name?.trim() || existing.name;
    if (input.sandbox === undefined) {
      resolvedSandbox = existing.config["sandbox"] === true;
    }
    const prevDecrypted = getVault().decrypt(existing.encryptedCredentials);
    if (typeof prevDecrypted["clientId"] === "string") {
      storedClientId = prevDecrypted["clientId"].trim() || undefined;
    }
    if (typeof prevDecrypted["clientSecret"] === "string") {
      storedClientSecret = prevDecrypted["clientSecret"].trim() || undefined;
    }
  }

  const uiClientId = input.clientId?.trim() || undefined;
  const uiClientSecret = input.clientSecret?.trim() || undefined;
  const clientId =
    uiClientId || storedClientId || oauthOptions.allegroClientId?.trim();
  const clientSecret =
    uiClientSecret ||
    storedClientSecret ||
    oauthOptions.allegroClientSecret?.trim();

  if (!clientId || !clientSecret) {
    throw new UnprocessableEntityError(
      "Allegro Client ID and Client Secret are required.",
    );
  }

  const usedNonEnvClientApp = Boolean(
    uiClientId || uiClientSecret || storedClientId || storedClientSecret,
  );
  const encryptedClientApp = usedNonEnvClientApp
    ? getVault().encrypt({ clientId, clientSecret })
    : undefined;

  const stateVault = oauthOptions.stateSecret
    ? new CredentialVault(oauthOptions.stateSecret)
    : getVault();
  const now = Date.now();
  pruneConsumedOAuthNonces(now);
  const state = encodeAllegroOAuthState(stateVault, {
    accountId: auth.accountId,
    integrationId: resolvedIntegrationId,
    name: resolvedName,
    sandbox: resolvedSandbox,
    redirectUri,
    ...(encryptedClientApp ? { encryptedClientApp } : {}),
    exp: now + ALLEGRO_OAUTH_STATE_TTL_MS,
  });

  const authBaseUrl = resolveAllegroAuthBaseUrl(resolvedSandbox);
  const authorizeUrl = `${authBaseUrl}/auth/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;

  return { authorizeUrl, redirectUri };
}

export async function exchangeAllegroOAuthOperation(
  db: DbClient,
  getVault: () => CredentialVault,
  oauthOptions: AllegroOAuthOptions,
  auth: AuthContext,
  input: AllegroOAuthExchangeRequest,
): Promise<AllegroOAuthExchangeResponse> {
  const stateVault = oauthOptions.stateSecret
    ? new CredentialVault(oauthOptions.stateSecret)
    : getVault();
  const state = consumeAllegroOAuthState(
    stateVault,
    input.state,
    auth.accountId,
  );

  const vault = getVault();
  let clientId = oauthOptions.allegroClientId?.trim();
  let clientSecret = oauthOptions.allegroClientSecret?.trim();
  let persistClientApp = false;

  if (state.encryptedClientApp) {
    const decryptedApp = vault.decrypt(state.encryptedClientApp);
    if (
      typeof decryptedApp["clientId"] === "string" &&
      typeof decryptedApp["clientSecret"] === "string"
    ) {
      clientId = decryptedApp["clientId"].trim();
      clientSecret = decryptedApp["clientSecret"].trim();
      persistClientApp = true;
    }
  }

  if (!clientId || !clientSecret) {
    throw new UnprocessableEntityError(
      "Allegro Client ID and Client Secret are required.",
    );
  }

  const authBaseUrl = resolveAllegroAuthBaseUrl(state.sandbox);
  const basicAuth =
    "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const fetcher = oauthOptions.fetcher ?? fetch;
  const tokenUrl = `${authBaseUrl}/auth/oauth/token`;
  const tokenBodyParams = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: state.redirectUri,
  });

  const tokenRes = await fetcher(tokenUrl, {
    method: "POST",
    headers: {
      Authorization: basicAuth,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: tokenBodyParams.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  const tokenBody: unknown = await tokenRes.json().catch(() => null);
  const tokenEntries =
    typeof tokenBody === "object" &&
    tokenBody !== null &&
    !Array.isArray(tokenBody)
      ? new Map<string, unknown>(Object.entries(tokenBody))
      : new Map<string, unknown>();

  const accessToken = tokenEntries.get("access_token");
  const refreshToken = tokenEntries.get("refresh_token");
  const expiresIn = tokenEntries.get("expires_in");

  if (
    !tokenRes.ok ||
    typeof accessToken !== "string" ||
    accessToken.length === 0
  ) {
    const errDesc =
      typeof tokenEntries.get("error_description") === "string"
        ? String(tokenEntries.get("error_description"))
        : typeof tokenEntries.get("error") === "string"
          ? String(tokenEntries.get("error"))
          : `HTTP ${tokenRes.status}`;
    throw new UnprocessableEntityError(
      `Allegro token exchange failed: ${errDesc}`,
    );
  }

  const expiresInSec =
    typeof expiresIn === "number" && Number.isFinite(expiresIn)
      ? expiresIn
      : 43_200;
  const tokenExpiresAtMs = Date.now() + expiresInSec * 1000;
  const refreshTokenStr =
    typeof refreshToken === "string" && refreshToken.length > 0
      ? refreshToken
      : undefined;

  const baseUrl = state.sandbox
    ? PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].sandbox
    : PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].production;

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
        accessToken,
        ...(refreshTokenStr ? { refreshToken: refreshTokenStr } : {}),
        ...(persistClientApp ? { clientId, clientSecret } : {}),
        tokenExpiresAt: tokenExpiresAtMs,
        baseUrl,
      };
      const encrypted = vault.encrypt(nextCredentials);
      const nextConfig = buildAllegroConfigMeta(nextCredentials, {
        ...(existing.config ?? {}),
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
    accessToken,
    ...(refreshTokenStr ? { refreshToken: refreshTokenStr } : {}),
    ...(persistClientApp ? { clientId, clientSecret } : {}),
    tokenExpiresAt: tokenExpiresAtMs,
    baseUrl,
  };
  const encrypted = vault.encrypt(nextCredentials);
  const nextConfig = buildAllegroConfigMeta(nextCredentials, {
    sandbox: state.sandbox,
  });

  const createdRow = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(integrations)
      .values({
        accountId: auth.accountId,
        name: state.name,
        type: IntegrationType.MARKETPLACE,
        provider: CoreIntegrationProvider.ALLEGRO,
        status: "ACTIVE",
        encryptedCredentials: encrypted,
        config: nextConfig,
      })
      .returning({
        id: integrations.id,
        accountId: integrations.accountId,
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
      throw new Error("Failed to create Allegro integration.");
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

    await enqueueInitialMarketplaceSyncsInTx(tx, auth.accountId, inserted.id);

    return inserted;
  });

  return {
    integration: toIntegrationDto(createdRow),
    mode: "created",
  };
}
