import {
  CoreIntegrationProvider,
  PROVIDER_BASE_URLS,
} from "@openbase/contracts";
import { RateLimiter } from "@openbase/integrations-core";

export interface InPostClientConfig {
  token: string;
  organizationId: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  rateLimiter?: RateLimiter;
}

export class InPostBaseClient {
  readonly baseUrl: string;
  readonly token: string;
  readonly organizationId: string;
  readonly fetcher: typeof fetch;
  readonly rateLimiter: RateLimiter;
  private readonly ownsRateLimiter: boolean;

  constructor(config: InPostClientConfig) {
    this.baseUrl =
      config.baseUrl ||
      PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].production;
    this.token = config.token;
    this.organizationId = config.organizationId;
    this.fetcher = config.fetcher || fetch;
    if (config.rateLimiter) {
      this.rateLimiter = config.rateLimiter;
      this.ownsRateLimiter = false;
    } else {
      this.rateLimiter = new RateLimiter(10, 1000);
      this.ownsRateLimiter = true;
    }
  }

  async fetch(url: string | URL, init?: RequestInit): Promise<Response> {
    await this.rateLimiter.acquire();
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    return this.fetcher(url.toString(), {
      ...init,
      headers,
    });
  }

  destroy(): void {
    if (this.ownsRateLimiter) {
      this.rateLimiter.destroy();
    }
  }
}
