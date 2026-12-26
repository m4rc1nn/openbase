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

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Failed to fetch InPost tracking: ${response.status} ${response.statusText}${body ? ` - ${body.slice(0, 500)}` : ""}`,
      );
    }

    const data: unknown = await response.json();
    return inPostTrackingValidator.parse(data, "InPost tracking response");
  }
}
