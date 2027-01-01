import {
  CoreIntegrationProvider,
  PROVIDER_BASE_URLS,
} from "@openbase/contracts";
import { BaseHttpClient, type RateLimiter } from "@openbase/integrations-core";

export interface ErliClientConfig {
  apiKey: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  rateLimiter?: RateLimiter;
}

const DEFAULT_USER_AGENT = "OpenBase/1.0";

export class ErliBaseClient extends BaseHttpClient {
  private currentApiKey: string;

  constructor(config: ErliClientConfig) {
    super({
      baseUrl:
        config.baseUrl ||
        PROVIDER_BASE_URLS[CoreIntegrationProvider.ERLI].production,
      fetcher: config.fetcher,
      rateLimiter: config.rateLimiter,
      defaultRateLimit: { maxRequestsPerInterval: 20, intervalMs: 1000 },
      maxRateLimitRetries: 2,
    });
    this.currentApiKey = config.apiKey;
  }

  get apiKey(): string {
    return this.currentApiKey;
  }

  setApiKey(apiKey: string): void {
    this.currentApiKey = apiKey;
  }

  override async fetch(
    url: string | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.currentApiKey}`);
    }
    if (!headers.has("User-Agent")) {
      headers.set("User-Agent", DEFAULT_USER_AGENT);
    }
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    if (init?.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return super.fetch(url, {
      ...init,
      headers,
    });
  }
}
