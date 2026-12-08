import {
  CoreIntegrationProvider,
  PROVIDER_BASE_URLS,
  type AllegroCredentials,
} from "@openbase/contracts";
import {
  InMemoryRefreshLock,
  isRecord,
  type LockHandle,
} from "@openbase/integrations-core";

export interface TokenRefreshLock {
  acquire(key: string, ttlMs?: number): Promise<LockHandle>;
}

export interface RefreshedAllegroTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
}

export interface RefreshAllegroTokenOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
  readonly authBaseUrl?: string;
  readonly fetcher?: typeof fetch;
}

export interface ExchangeAllegroCodeOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly code: string;
  readonly redirectUri: string;
  readonly authBaseUrl?: string;
  readonly fetcher?: typeof fetch;
}

export class AllegroOAuthTokenError extends Error {
  readonly status: number;
  readonly oauthError?: string;
  readonly isInvalidGrant: boolean;

  constructor(message: string, status: number, oauthError?: string) {
    super(message);
    this.name = "AllegroOAuthTokenError";
    this.status = status;
    this.oauthError = oauthError;
    this.isInvalidGrant =
      status === 400 ||
      status === 401 ||
      oauthError === "invalid_grant" ||
      oauthError === "invalid_token";
  }
}

export interface EnsureFreshAllegroCredentialsOptions {
  readonly credentials: AllegroCredentials;
  readonly lock?: TokenRefreshLock;
  readonly bufferMs?: number;
  readonly fetcher?: typeof fetch;
  readonly onTokenRefreshed?: (
    updated: AllegroCredentials,
  ) => Promise<void> | void;
}

const DEFAULT_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const defaultLock = new InMemoryRefreshLock();

export function resolveAllegroAuthBaseUrl(apiBaseUrl?: string): string {
  const raw =
    apiBaseUrl ||
    PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].production;
  try {
    const hostname = new URL(raw).hostname.toLowerCase();
    if (
      hostname === "allegrosandbox.pl" ||
      hostname.endsWith(".allegrosandbox.pl")
    ) {
      return "https://allegro.pl.allegrosandbox.pl";
    }
  } catch {
    // Invalid URL falls back to production auth host
  }
  return "https://allegro.pl";
}

function parseExpiresAtMs(value: number | string | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

export function isAllegroTokenExpiringSoon(
  tokenExpiresAt: number | string | undefined,
  bufferMs: number = DEFAULT_REFRESH_BUFFER_MS,
  nowMs: number = Date.now(),
): boolean {
  const expiresAtMs = parseExpiresAtMs(tokenExpiresAt);
  if (expiresAtMs === null) {
    return false;
  }
  return expiresAtMs <= nowMs + bufferMs;
}

function buildBasicAuthHeader(clientId: string, clientSecret: string): string {
  return (
    "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64")
  );
}

async function parseTokenResponse(
  response: Response,
  fallbackRefreshToken: string,
  operationLabel: string,
): Promise<RefreshedAllegroTokens> {
  const body: unknown = await response.json().catch(() => null);
  if (
    !response.ok ||
    !isRecord(body) ||
    typeof body["access_token"] !== "string" ||
    body["access_token"].length === 0
  ) {
    const oauthError =
      isRecord(body) && typeof body["error"] === "string"
        ? body["error"]
        : undefined;
    const description =
      isRecord(body) && typeof body["error_description"] === "string"
        ? body["error_description"]
        : undefined;
    const detail = description ?? oauthError;
    throw new AllegroOAuthTokenError(
      detail
        ? `Allegro OAuth2 ${operationLabel} failed (HTTP ${response.status}): ${detail}`
        : `Allegro OAuth2 ${operationLabel} failed (HTTP ${response.status}).`,
      response.status,
      oauthError,
    );
  }

  const expiresInSec =
    typeof body["expires_in"] === "number" &&
    Number.isFinite(body["expires_in"])
      ? body["expires_in"]
      : 43_200;
  const nextRefreshToken =
    typeof body["refresh_token"] === "string" &&
    body["refresh_token"].length > 0
      ? body["refresh_token"]
      : fallbackRefreshToken;

  return {
    accessToken: body["access_token"],
    refreshToken: nextRefreshToken,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
}

const OAUTH_TIMEOUT_MS = 15_000;

export async function exchangeAllegroOAuthCode(
  options: ExchangeAllegroCodeOptions,
): Promise<RefreshedAllegroTokens> {
  const fetcher = options.fetcher ?? fetch;
  const authBaseUrl = (options.authBaseUrl ?? "https://allegro.pl").replace(
    /\/+$/,
    "",
  );
  const url = `${authBaseUrl}/auth/oauth/token`;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: options.code,
    redirect_uri: options.redirectUri,
  });
  const response = await fetcher(url, {
    method: "POST",
    headers: {
      Authorization: buildBasicAuthHeader(
        options.clientId,
        options.clientSecret,
      ),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
  });

  return parseTokenResponse(response, "", "authorization code exchange");
}

export async function refreshAllegroOAuthToken(
  options: RefreshAllegroTokenOptions,
): Promise<RefreshedAllegroTokens> {
  const fetcher = options.fetcher ?? fetch;
  const authBaseUrl = (options.authBaseUrl ?? "https://allegro.pl").replace(
    /\/+$/,
    "",
  );
  const url = `${authBaseUrl}/auth/oauth/token`;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: options.refreshToken,
  });
  const response = await fetcher(url, {
    method: "POST",
    headers: {
      Authorization: buildBasicAuthHeader(
        options.clientId,
        options.clientSecret,
      ),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
  });

  return parseTokenResponse(response, options.refreshToken, "token refresh");
}

export async function ensureFreshAllegroCredentials(
  options: EnsureFreshAllegroCredentialsOptions,
): Promise<AllegroCredentials> {
  const { credentials } = options;
  const expiresAtMs = parseExpiresAtMs(credentials.tokenExpiresAt);
  const bufferMs = options.bufferMs ?? DEFAULT_REFRESH_BUFFER_MS;

  if (expiresAtMs === null || expiresAtMs > Date.now() + bufferMs) {
    return credentials;
  }

  if (
    !credentials.refreshToken ||
    !credentials.clientId ||
    !credentials.clientSecret
  ) {
    return credentials;
  }

  const lock = options.lock ?? defaultLock;
  const lockKey = `lock:token-refresh:allegro:${credentials.integrationId ?? credentials.clientId}`;
  const handle = await lock.acquire(lockKey, 10_000);
  if (!handle.acquired) {
    return credentials;
  }

  try {
    const refreshed = await refreshAllegroOAuthToken({
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      refreshToken: credentials.refreshToken,
      authBaseUrl: resolveAllegroAuthBaseUrl(credentials.baseUrl),
      fetcher: options.fetcher,
    });

    const updated: AllegroCredentials = {
      ...credentials,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      tokenExpiresAt: refreshed.expiresAt,
    };

    if (options.onTokenRefreshed) {
      await options.onTokenRefreshed(updated);
    }

    return updated;
  } finally {
    await handle.release();
  }
}
