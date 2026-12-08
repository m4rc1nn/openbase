import {
  CoreIntegrationProvider,
  PROVIDER_BASE_URLS,
} from "@openbase/contracts";
import { BaseHttpClient, type RateLimiter } from "@openbase/integrations-core";

export interface InPostClientConfig {
  token: string;
  organizationId: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  rateLimiter?: RateLimiter;
}

export class InPostBaseClient extends BaseHttpClient {
  readonly token: string;
  readonly organizationId: string;

  constructor(config: InPostClientConfig) {
    super({
      baseUrl:
        config.baseUrl ||
        PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].production,
      fetcher: config.fetcher,
      rateLimiter: config.rateLimiter,
      defaultRateLimit: { maxRequestsPerInterval: 10, intervalMs: 1000 },
    });
    this.token = config.token;
    this.organizationId = config.organizationId;
  }

  override async fetch(
    url: string | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    return super.fetch(url, {
      ...init,
      headers,
    });
  }
}
