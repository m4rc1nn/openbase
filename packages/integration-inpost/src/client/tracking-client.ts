import { throwIfIntegrationErrorResponse } from "@openbase/integrations-core";
import type { InPostBaseClient } from "./base-client";
import {
  inPostTrackingValidator,
  type InPostTrackingResponse,
} from "../schemas/index";

export class InPostTrackingClient {
  constructor(private readonly baseClient: InPostBaseClient) {}

  async getTracking(trackingNumber: string): Promise<InPostTrackingResponse> {
    const url = `${this.baseClient.baseUrl}/v1/tracking/${encodeURIComponent(trackingNumber)}`;
    const response = await this.baseClient.fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    await throwIfIntegrationErrorResponse({
      provider: "INPOST",
      operation: "getTracking",
      response,
      formatMessage: (detail) =>
        `Failed to fetch InPost tracking: ${response.status} ${response.statusText}${detail ? ` - ${detail}` : ""}`,
    });

    const data: unknown = await response.json();
    return inPostTrackingValidator.parse(data, "InPost tracking response");
  }
}
