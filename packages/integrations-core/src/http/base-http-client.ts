import { RateLimiter } from "../resilience/rate-limiter";

export interface BaseHttpClientConfig {
  readonly baseUrl: string;
  readonly fetcher?: typeof fetch;
  readonly rateLimiter?: RateLimiter;
  readonly defaultRateLimit?: {
    readonly maxRequestsPerInterval: number;
    readonly intervalMs: number;
  };
  readonly defaultTimeoutMs?: number;
  readonly maxRateLimitRetries?: number;
  readonly maxRetryAfterMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRY_AFTER_MS = 30_000;

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : null;
  }
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    return Math.max(0, parsedDateMs - Date.now());
  }
  return null;
}

function composeAbortSignal(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!callerSignal) {
    return timeoutSignal;
  }
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  return callerSignal;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Provider-agnostic HTTP client with rate limiting, trailing-slash normalization,
 * default request timeout via AbortSignal, and HTTP 429 Retry-After handling.
 */
export class BaseHttpClient {
  readonly baseUrl: string;
  readonly fetcher: typeof fetch;
  readonly rateLimiter: RateLimiter;
  private readonly ownsRateLimiter: boolean;
  private readonly defaultTimeoutMs: number;
  private readonly maxRateLimitRetries: number;
  private readonly maxRetryAfterMs: number;

  constructor(config: BaseHttpClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.fetcher = config.fetcher ?? fetch;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRateLimitRetries = config.maxRateLimitRetries ?? 1;
    this.maxRetryAfterMs = config.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS;

    if (config.rateLimiter) {
      this.rateLimiter = config.rateLimiter;
      this.ownsRateLimiter = false;
    } else {
      const limit = config.defaultRateLimit ?? {
        maxRequestsPerInterval: 50,
        intervalMs: 1000,
      };
      this.rateLimiter = new RateLimiter(
        limit.maxRequestsPerInterval,
        limit.intervalMs,
      );
      this.ownsRateLimiter = true;
    }
  }

  async fetch(url: string | URL, init?: RequestInit): Promise<Response> {
    let attempt = 0;
    while (true) {
      await this.rateLimiter.acquire();
      const signal = composeAbortSignal(init?.signal, this.defaultTimeoutMs);
      const response = await this.fetcher(url.toString(), {
        ...init,
        signal,
      });

      if (response.status === 429 && attempt < this.maxRateLimitRetries) {
        attempt += 1;
        const retryAfterMs = parseRetryAfterMs(
          response.headers.get("retry-after"),
        );
        const waitMs = Math.min(retryAfterMs ?? 1000, this.maxRetryAfterMs);
        if (waitMs > 0) {
          await sleep(waitMs);
        }
        continue;
      }

      return response;
    }
  }

  destroy(): void {
    if (this.ownsRateLimiter) {
      this.rateLimiter.destroy();
    }
  }
}
