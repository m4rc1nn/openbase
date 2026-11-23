import { InPostBaseClient } from "./base-client.js";
import {
  inPostPointsValidator,
  type InPostPointsResponse,
} from "../schemas/index.js";

export interface SearchPointsParams {
  query?: string;
  relativePoint?: string;
  latitude?: number;
  longitude?: number;
}

export class InPostPointsClient {
  constructor(private readonly baseClient: InPostBaseClient) {}

  async searchPoints(
    params?: SearchPointsParams,
  ): Promise<InPostPointsResponse> {
    const url = new URL(`${this.baseClient.baseUrl}/v1/points`);
    if (params?.query) {
      url.searchParams.set("name", params.query);
    }
    if (params?.relativePoint) {
      url.searchParams.set("relative_point", params.relativePoint);
    }
    if (params?.latitude && params?.longitude) {
      url.searchParams.set(
        "relative_point",
        `${params.latitude},${params.longitude}`,
      );
    }

    const response = await this.baseClient.fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(
        `InPost API error: ${response.status} ${response.statusText}`,
      );
    }

    const data: unknown = await response.json();
    return inPostPointsValidator.parse(data, "InPost points response");
  }
}
