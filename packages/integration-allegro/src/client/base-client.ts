import { RateLimiter } from "@openbase/integrations-core";

export interface AllegroClientConfig {
  accessToken: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  rateLimiter?: RateLimiter;
}

export class AllegroBaseClient {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly fetcher: typeof fetch;
  readonly rateLimiter: RateLimiter;
  private readonly ownsRateLimiter: boolean;

  constructor(config: AllegroClientConfig) {
    this.baseUrl = config.baseUrl || "https://api.allegro.pl";
    this.accessToken = config.accessToken;
    this.fetcher = config.fetcher || fetch;
    if (config.rateLimiter) {
      this.rateLimiter = config.rateLimiter;
      this.ownsRateLimiter = false;
    } else {
      // Allegro API rate limit: 9000 req/min = 150 req/sec
      this.rateLimiter = new RateLimiter(150, 1000);
      this.ownsRateLimiter = true;
    }
  }

  async fetch(url: string | URL, init?: RequestInit): Promise<Response> {
    await this.rateLimiter.acquire();
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    }
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/vnd.allegro.public.v1+json");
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
