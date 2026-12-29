import {
  erliOrderChangesResponseValidator,
  erliOrdersSearchResponseValidator,
  erliOrderValidator,
  type ErliOrder,
  type ErliOrderChangeItem,
} from "../schemas/index";
import type { ErliBaseClient } from "./base-client";
import { throwIfErliErrorResponse } from "./errors";

export interface SearchOrdersParams {
  readonly sinceIso?: string;
  readonly after?: string;
  readonly limit?: number;
}

export class ErliOrdersClient {
  constructor(private readonly base: ErliBaseClient) {}

  async searchOrders(params: SearchOrdersParams): Promise<ErliOrder[]> {
    const limit = params.limit ?? 200;
    const pagination: Record<string, unknown> = {
      sortField: "updated",
      order: "ASC",
      limit,
      ...(params.after ? { after: params.after } : {}),
    };

    const body: Record<string, unknown> = { pagination };
    if (params.sinceIso) {
      body["filter"] = {
        field: "updated",
        operator: ">=",
        value: params.sinceIso,
      };
    }

    const response = await this.base.fetch(
      `${this.base.baseUrl}/orders/_search`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    await throwIfErliErrorResponse(response, "searchOrders");
    const raw: unknown = await response.json();
    return erliOrdersSearchResponseValidator.parse(raw, "POST /orders/_search");
  }

  async getOrder(orderId: string): Promise<ErliOrder> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/orders/${encodeURIComponent(orderId)}`,
      { method: "GET" },
    );
    await throwIfErliErrorResponse(response, "getOrder");
    const raw: unknown = await response.json();
    return erliOrderValidator.parse(raw, `GET /orders/${orderId}`);
  }

  async searchOrderChanges(limit = 500): Promise<ErliOrderChangeItem[]> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/orders/changes/_search`,
      {
        method: "POST",
        body: JSON.stringify({ limit }),
      },
    );
    await throwIfErliErrorResponse(response, "searchOrderChanges");
    const raw: unknown = await response.json();
    return erliOrderChangesResponseValidator.parse(
      raw,
      "POST /orders/changes/_search",
    );
  }

  async markOrderChangesRead(lastMessageId: string): Promise<void> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/orders/changes/mark-read`,
      {
        method: "POST",
        body: JSON.stringify({ lastMessageId }),
      },
    );
    await throwIfErliErrorResponse(response, "markOrderChangesRead");
  }
}
