import { describe, expect, it, vi } from "vitest";
import { SchemaValidationError } from "@openbase/integrations-core";
import { AllegroMarketplaceAdapter } from "../src/adapter";
import saleOffersProductionFixture from "./fixtures/sale-offers-production.json" with { type: "json" };

describe("AllegroMarketplaceAdapter.fetchOffers", () => {
  it("fetches active offers, preserves externalSku separately, and handles pagination", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          offers: [
            {
              id: "123456789",
              name: "USB-C Cable 2m",
              external: { id: "SKU-USBC-2M" },
              primaryImage: {
                url: "https://a.allegroimg.com/original/111111/usbc",
              },
              sellingMode: { price: { amount: "29.99", currency: "PLN" } },
              stock: { available: 15 },
              publication: { status: "ACTIVE" },
            },
            {
              id: "987654321",
              name: "HDMI Adapter",
              external: null,
              sellingMode: { price: { amount: "49.00", currency: "PLN" } },
              stock: { available: 4 },
              publication: { status: "ACTIVE" },
            },
          ],
          count: 2,
          totalCount: 2,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const adapter = new AllegroMarketplaceAdapter({ fetcher });
    const result = await adapter.fetchOffers({
      accessToken: "test-token",
      baseUrl: "https://api.allegro.pl.allegrosandbox.pl",
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toContain(
      "/sale/offers?limit=1000&offset=0",
    );
    expect(fetcher.mock.calls[0]?.[0]).not.toContain("publication.status=");
    expect(result.nextCursor).toBeUndefined();
    expect(result.totalCount).toBe(2);
    expect(result.offers).toEqual([
      {
        externalOfferId: "123456789",
        externalSku: "SKU-USBC-2M",
        name: "USB-C Cable 2m",
        ean: null,
        imageUrl: "https://a.allegroimg.com/original/111111/usbc",
        priceGross: "29.99",
        currency: "PLN",
        vatRate: null,
        stock: 15,
        publicationStatus: "ACTIVE",
      },
      {
        externalOfferId: "987654321",
        externalSku: null,
        name: "HDMI Adapter",
        ean: null,
        imageUrl: null,
        priceGross: "49.00",
        currency: "PLN",
        vatRate: null,
        stock: 4,
        publicationStatus: "ACTIVE",
      },
    ]);

    adapter.destroy();
  });

  it("handles production Allegro offers with null sellingMode, price, stock, and ended status", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify(saleOffersProductionFixture), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const adapter = new AllegroMarketplaceAdapter({ fetcher });
    const result = await adapter.fetchOffers({
      accessToken: "test-token",
      baseUrl: "https://api.allegro.pl",
    });

    expect(result.offers).toEqual([
      {
        externalOfferId: "1500000001",
        externalSku: "SP-BOX-01",
        name: "Zestaw Prezentowy Slodka Paka",
        ean: null,
        imageUrl: "https://a.allegroimg.com/original/111111/sp-box-01",
        priceGross: "89.99",
        currency: "PLN",
        vatRate: null,
        stock: 24,
        publicationStatus: "ACTIVE",
      },
      {
        externalOfferId: "1500000002",
        externalSku: null,
        name: "Licytacja Zestaw Limitowany",
        ean: null,
        imageUrl: null,
        priceGross: "0.00",
        currency: "PLN",
        vatRate: null,
        stock: 1,
        publicationStatus: "ACTIVE",
      },
      {
        externalOfferId: "1500000003",
        externalSku: null,
        name: "Szkic Oferty Bez Ceny",
        ean: null,
        imageUrl: null,
        priceGross: "0.00",
        currency: "PLN",
        vatRate: null,
        stock: 0,
        publicationStatus: "INACTIVE",
      },
      {
        externalOfferId: "1500000004",
        externalSku: "SP-OLD-04",
        name: "Oferta Zakonczona",
        ean: null,
        imageUrl: null,
        priceGross: "19.50",
        currency: "PLN",
        vatRate: null,
        stock: 0,
        publicationStatus: "ENDED",
      },
    ]);

    adapter.destroy();
  });

  it("throws SchemaValidationError when required offer fields are missing or malformed", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          offers: [{ id: "123", name: 42 }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const adapter = new AllegroMarketplaceAdapter({ fetcher });
    await expect(
      adapter.fetchOffers({
        accessToken: "test-token",
        baseUrl: "https://api.allegro.pl",
      }),
    ).rejects.toBeInstanceOf(SchemaValidationError);

    adapter.destroy();
  });
});
