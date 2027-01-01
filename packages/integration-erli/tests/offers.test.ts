import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ErliMarketplaceAdapter } from "../src/index";

function loadFixture<T>(name: string): T {
  const path = resolve(import.meta.dirname, "fixtures", name);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const BASE_CREDS = {
  apiKey: "erli-secret-key",
  accountId: "11111111-1111-4111-8111-111111111111",
  integrationId: "22222222-2222-4222-8222-222222222222",
};

describe("ErliMarketplaceAdapter.fetchOffers", () => {
  it("fetches and maps products with numeric or string externalId", async () => {
    const productsFixture = loadFixture<unknown[]>("products-search.json");
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      expect(String(input)).toBe(
        "https://erli.pl/svc/shop-api/products/_search",
      );
      const parsed = JSON.parse(String(init?.body)) as {
        pagination: { after?: string; sortField: string; limit: number };
      };
      expect(parsed.pagination.sortField).toBe("externalId");
      expect(parsed.pagination.limit).toBe(200);
      expect(parsed.pagination.after).toBe("EXT-001");
      return jsonResponse(productsFixture);
    });

    const adapter = new ErliMarketplaceAdapter({ fetcher });
    const result = await adapter.fetchOffers(BASE_CREDS, "EXT-001");

    expect(result.offers).toHaveLength(2);
    expect(result.nextCursor).toBeUndefined();
    expect(result.offers[0]).toMatchObject({
      externalOfferId: "EXT-101",
      externalSku: "KUBEK-01",
      ean: "5901234567890",
      priceGross: "55.00",
      currency: "PLN",
      vatRate: "23",
      stock: 14,
      publicationStatus: "ACTIVE",
      imageUrl: "https://cdn.erli.pl/kubek.jpg",
    });
    expect(result.offers[1]).toMatchObject({
      externalOfferId: "202",
      externalSku: null,
      priceGross: "70.00",
      currency: "EUR",
      vatRate: "ZW",
      stock: 0,
      publicationStatus: "ARCHIVED",
      imageUrl: null,
    });
    adapter.destroy();
  });

  it("returns nextCursor on full 200-item pages and stops when cursor repeats", async () => {
    const productsFixture = loadFixture<Record<string, unknown>[]>(
      "products-search.json",
    );
    const fullPage = Array.from({ length: 200 }, (_, i) => ({
      ...productsFixture[0],
      externalId: `EXT-${String(i + 1).padStart(3, "0")}`,
    }));

    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(fullPage));
    const adapter = new ErliMarketplaceAdapter({ fetcher });

    const page1 = await adapter.fetchOffers(BASE_CREDS);
    expect(page1.nextCursor).toBe("EXT-200");

    const repeated = await adapter.fetchOffers(BASE_CREDS, "EXT-200");
    expect(repeated.nextCursor).toBeUndefined();
    adapter.destroy();
  });
});
