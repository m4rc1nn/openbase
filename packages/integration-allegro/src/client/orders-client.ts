import type { AllegroBaseClient } from "./base-client";
import { throwIfAllegroErrorResponse } from "./errors";
import {
  allegroCheckoutFormsValidator,
  allegroCheckoutFormValidator,
  allegroOrderEventsValidator,
  allegroOrderEventStatsValidator,
  type AllegroCheckoutForm,
  type AllegroCheckoutFormsResponse,
  type AllegroOrderEventsResponse,
  type AllegroOrderEventStats,
} from "../schemas/index";

export interface GetCheckoutFormsParams {
  boughtAtFrom?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface GetOrderEventsParams {
  from?: string;
  limit?: number;
  types?: readonly string[];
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
    if (params?.limit !== undefined) {
      url.searchParams.set("limit", params.limit.toString());
    }
    if (params?.offset !== undefined) {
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

  async getCheckoutForm(checkoutFormId: string): Promise<AllegroCheckoutForm> {
    const url = new URL(
      `${this.baseClient.baseUrl}/order/checkout-forms/${encodeURIComponent(checkoutFormId)}`,
    );
    const response = await this.baseClient.fetch(url, { method: "GET" });
    await throwIfAllegroErrorResponse(response, "getCheckoutForm");
    const data: unknown = await response.json();
    return allegroCheckoutFormValidator.parse(
      data,
      "Allegro checkout-form response",
    );
  }

  async getOrderEventStats(): Promise<AllegroOrderEventStats> {
    const url = new URL(`${this.baseClient.baseUrl}/order/event-stats`);
    const response = await this.baseClient.fetch(url, { method: "GET" });
    await throwIfAllegroErrorResponse(response, "getOrderEventStats");
    const data: unknown = await response.json();
    return allegroOrderEventStatsValidator.parse(
      data,
      "Allegro order event-stats response",
    );
  }

  async getOrderEvents(
    params?: GetOrderEventsParams,
  ): Promise<AllegroOrderEventsResponse> {
    const url = new URL(`${this.baseClient.baseUrl}/order/events`);
    if (params?.from) {
      url.searchParams.set("from", params.from);
    }
    url.searchParams.set("limit", String(params?.limit ?? 1000));
    if (params?.types) {
      for (const eventType of params.types) {
        url.searchParams.append("type", eventType);
      }
    }
    const response = await this.baseClient.fetch(url, { method: "GET" });
    await throwIfAllegroErrorResponse(response, "getOrderEvents");
    const data: unknown = await response.json();
    return allegroOrderEventsValidator.parse(
      data,
      "Allegro order events response",
    );
  }
}
