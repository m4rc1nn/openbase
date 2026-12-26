import type { AllegroBaseClient } from "./base-client";
import { throwIfAllegroErrorResponse } from "./errors";
import {
  allegroSaleOffersResponseValidator,
  type AllegroSaleOffersResponse,
} from "../schemas/index";

export interface GetAllegroOffersParams {
  limit?: number;
  offset?: number;
  publicationStatus?: "ACTIVE" | "INACTIVE" | "ACTIVATING" | "ENDED" | "ALL";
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
    if (publicationStatus !== "ALL") {
      url.searchParams.set("publication.status", publicationStatus);
    }

    const response = await this.baseClient.fetch(url.toString());

    await throwIfAllegroErrorResponse(response, "getOffers");

    const raw: unknown = await response.json();
    return allegroSaleOffersResponseValidator.parse(
      raw,
      "Allegro sale offers response",
    );
  }
}
