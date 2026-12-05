const DEFAULT_DEV_API_URL = "http://localhost:4001";
const DEFAULT_PROXY_TIMEOUT_MS = 30_000;
export const DEFAULT_SESSION_COOKIE_NAME = "openbase_session";

export interface BffConfig {
  readonly apiBaseUrl: string;
  readonly isDevelopment: boolean;
  readonly sessionCookieName: string;
  readonly cookieSecure: boolean;
  readonly timeoutMs: number;
}

function parseOptionalBoolean(value: string | undefined): boolean | undefined {
  if (!value) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  return undefined;
}

export function getBffConfig(env: NodeJS.ProcessEnv = process.env): BffConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const isDevelopment = nodeEnv === "development";
  const isTest = nodeEnv === "test";

  const rawApiUrl = env.OPENBASE_API_URL?.trim();
  let apiBaseUrl: string;

  if (rawApiUrl && rawApiUrl.length > 0) {
    apiBaseUrl = rawApiUrl.replace(/\/+$/, "");
  } else if (isDevelopment || isTest) {
    apiBaseUrl = DEFAULT_DEV_API_URL;
  } else {
    throw new Error(
      "OPENBASE_API_URL must be configured when running outside development.",
    );
  }

  const sessionCookieName =
    env.SESSION_COOKIE_NAME?.trim() || DEFAULT_SESSION_COOKIE_NAME;
  const explicitSecure = parseOptionalBoolean(env.COOKIE_SECURE);
  const cookieSecure =
    explicitSecure !== undefined ? explicitSecure : nodeEnv === "production";

  return {
    apiBaseUrl,
    isDevelopment,
    sessionCookieName,
    cookieSecure,
    timeoutMs: DEFAULT_PROXY_TIMEOUT_MS,
  };
}
