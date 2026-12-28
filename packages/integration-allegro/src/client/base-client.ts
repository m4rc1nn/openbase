import {
  CoreIntegrationProvider,
  PROVIDER_BASE_URLS,
} from "@openbase/contracts";
import { BaseHttpClient, type RateLimiter } from "@openbase/integrations-core";

export interface AllegroClientConfig {
  accessToken: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  rateLimiter?: RateLimiter;
}

export class AllegroBaseClient extends BaseHttpClient {
  private currentAccessToken: string;

  constructor(config: AllegroClientConfig) {
    super({
      baseUrl:
        config.baseUrl ||
        PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].production,
      fetcher: config.fetcher,
      rateLimiter: config.rateLimiter,
      defaultRateLimit: { maxRequestsPerInterval: 150, intervalMs: 1000 },
    });
    this.currentAccessToken = config.accessToken;
  }

  get accessToken(): string {
    return this.currentAccessToken;
  }

  setAccessToken(token: string): void {
    this.currentAccessToken = token;
  }

  override async fetch(
    url: string | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.currentAccessToken}`);
    }
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/vnd.allegro.public.v1+json");
    }
    return super.fetch(url, {
      ...init,
      headers,
    });
  }
}
