import type { AllegroBaseClient } from "./base-client";
import {
  allegroSaleOffersResponseValidator,
  type AllegroSaleOffersResponse,
} from "../schemas/index";

export interface GetAllegroOffersParams {
  limit?: number;
  offset?: number;
  publicationStatus?: "ACTIVE" | "INACTIVE" | "ACTIVATING" | "ENDED";
}

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) {
    return 1000;
  }
  const seconds = Number.parseInt(headerValue, 10);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 30_000);
  }
  return 1000;
}

export class AllegroOffersClient {
  constructor(private readonly baseClient: AllegroBaseClient) {}

  async getOffers(
    params: GetAllegroOffersParams = {},
  ): Promise<AllegroSaleOffersResponse> {
    const limit = params.limit ?? 100;
    const offset = params.offset ?? 0;
    const publicationStatus = params.publicationStatus ?? "ACTIVE";

    const url = new URL(`${this.baseClient.baseUrl}/sale/offers`);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("offset", String(offset));
    url.searchParams.set("publication.status", publicationStatus);

    let response = await this.baseClient.fetch(url.toString());

    if (response.status === 429) {
      const waitMs = parseRetryAfterMs(response.headers.get("retry-after"));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      response = await this.baseClient.fetch(url.toString());
    }

    if (!response.ok) {
      throw new Error(
        `Allegro getOffers failed: ${response.status} ${response.statusText}`,
      );
    }

    const raw: unknown = await response.json();
    return allegroSaleOffersResponseValidator.parse(
      raw,
      "Allegro sale offers response",
    );
  }
}
