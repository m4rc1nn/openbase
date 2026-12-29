import {
  erliBatchUpdateResponseValidator,
  erliProductsSearchResponseValidator,
  type ErliProduct,
} from "../schemas/index";
import type { ErliBaseClient } from "./base-client";
import { ErliApiError, throwIfErliErrorResponse } from "./errors";

export interface SearchProductsParams {
  readonly after?: string;
  readonly limit?: number;
}

export interface StockUpdateEntry {
  readonly externalId: string;
  readonly stock: number;
}

const BATCH_UPDATE_CHUNK_SIZE = 100;

export class ErliProductsClient {
  constructor(private readonly base: ErliBaseClient) {}

  async searchProducts(params: SearchProductsParams): Promise<ErliProduct[]> {
    const limit = params.limit ?? 200;
    const pagination: Record<string, unknown> = {
      sortField: "externalId",
      order: "ASC",
      limit,
      ...(params.after ? { after: params.after } : {}),
    };

    const response = await this.base.fetch(
      `${this.base.baseUrl}/products/_search`,
      {
        method: "POST",
        body: JSON.stringify({ pagination }),
      },
    );
    await throwIfErliErrorResponse(response, "searchProducts");
    const raw: unknown = await response.json();
    return erliProductsSearchResponseValidator.parse(
      raw,
      "POST /products/_search",
    );
  }

  async batchUpdateStock(
    items: readonly StockUpdateEntry[],
    options: { readonly overrideFrozenStock: boolean },
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }

    for (let i = 0; i < items.length; i += BATCH_UPDATE_CHUNK_SIZE) {
      const chunk = items.slice(i, i + BATCH_UPDATE_CHUNK_SIZE);
      const payload = chunk.map((item) => ({
        externalId: item.externalId,
        stock: Math.max(0, Math.trunc(item.stock)),
        ...(options.overrideFrozenStock ? { overrideFrozen: ["stock"] } : {}),
      }));

      const response = await this.base.fetch(
        `${this.base.baseUrl}/products/batch-update`,
        {
          method: "PATCH",
          body: JSON.stringify(payload),
        },
      );
      await throwIfErliErrorResponse(response, "batchUpdateStock");
      const raw: unknown = await response.json();
      const results = erliBatchUpdateResponseValidator.parse(
        raw,
        "PATCH /products/batch-update",
      );

      const failed = results.filter((entry) => entry.status >= 400);
      if (failed.length > 0) {
        const first = failed[0];
        const detail = first?.error
          ? `${first.externalId}: ${first.error.polishMessage ?? first.error.message}`
          : `${failed.length} product(s) failed stock update`;
        throw new ErliApiError(
          "batchUpdateStock",
          first?.status ?? 400,
          "Batch Item Error",
          detail,
        );
      }
    }
  }
}
