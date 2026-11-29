import type { AllegroBaseClient } from "./base-client";
import { throwIfAllegroErrorResponse } from "./errors";
import {
  allegroCheckoutFormsValidator,
  type AllegroCheckoutFormsResponse,
} from "../schemas/index";

export interface GetCheckoutFormsParams {
  boughtAtFrom?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export class AllegroOrdersClient {
  constructor(private readonly baseClient: AllegroBaseClient) {}

  async getCheckoutForms(
    params?: GetCheckoutFormsParams,
  ): Promise<AllegroCheckoutFormsResponse> {
    const url = new URL(`${this.baseClient.baseUrl}/order/checkout-forms`);
    if (params?.boughtAtFrom) {
      url.searchParams.set("updatedAt.gte", params.boughtAtFrom);
    }
    if (params?.status) {
      url.searchParams.set("status", params.status);
    }
    if (params?.limit) {
      url.searchParams.set("limit", params.limit.toString());
    }
    if (params?.offset) {
      url.searchParams.set("offset", params.offset.toString());
    }

    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getCheckoutForms");

    const data: unknown = await response.json();
    return allegroCheckoutFormsValidator.parse(
      data,
      "Allegro checkout-forms response",
    );
  }
}
