const DEFAULT_DEV_API_URL = "http://localhost:4001";
const DEFAULT_PROXY_TIMEOUT_MS = 30_000;

export interface BffConfig {
  readonly apiBaseUrl: string;
  readonly devApiKey?: string;
  readonly isDevelopment: boolean;
  readonly timeoutMs: number;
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

  const rawDevApiKey = env.OPENBASE_DEV_API_KEY?.trim();
  const devApiKey =
    isDevelopment && rawDevApiKey && rawDevApiKey.length > 0
      ? rawDevApiKey
      : undefined;

  return {
    apiBaseUrl,
    devApiKey,
    isDevelopment,
    timeoutMs: DEFAULT_PROXY_TIMEOUT_MS,
  };
}
