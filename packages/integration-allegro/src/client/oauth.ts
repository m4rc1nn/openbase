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
  const normalized = (
    apiBaseUrl || PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].production
  ).toLowerCase();
  if (normalized.includes("allegrosandbox.pl")) {
    return "https://allegro.pl.allegrosandbox.pl";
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

export async function refreshAllegroOAuthToken(
  options: RefreshAllegroTokenOptions,
): Promise<RefreshedAllegroTokens> {
  const fetcher = options.fetcher ?? fetch;
  const authBaseUrl = (options.authBaseUrl ?? "https://allegro.pl").replace(
    /\/+$/,
    "",
  );
  const basicAuth =
    "Basic " +
    Buffer.from(`${options.clientId}:${options.clientSecret}`).toString(
      "base64",
    );

  const url = `${authBaseUrl}/auth/oauth/token?grant_type=refresh_token&refresh_token=${encodeURIComponent(options.refreshToken)}`;
  const response = await fetcher(url, {
    method: "POST",
    headers: {
      Authorization: basicAuth,
    },
  });

  const body: unknown = await response.json().catch(() => null);
  if (
    !response.ok ||
    !isRecord(body) ||
    typeof body["access_token"] !== "string" ||
    body["access_token"].length === 0
  ) {
    throw new Error(
      `Allegro OAuth2 token refresh failed (HTTP ${response.status}).`,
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
      : options.refreshToken;

  return {
    accessToken: body["access_token"],
    refreshToken: nextRefreshToken,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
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
