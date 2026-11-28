import { describe, it, expect, vi } from "vitest";
import type { MarketplaceOffersService } from "../../../src/services/marketplace-offers.service";
import { createJwtTestContext } from "./test-helpers";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440010";
const OFFER_ID = "550e8400-e29b-41d4-a716-446655440081";
const VARIANT_ID = "550e8400-e29b-41d4-a716-446655440051";
const LISTING_ID = "550e8400-e29b-41d4-a716-446655440091";

describe("Marketplace Offers /api/v1/marketplace-offers routes", () => {
  it("lists offers, triggers discovery sync, and runs manual + auto pairing with RBAC", async () => {
    const ctx = await createJwtTestContext();
    const service: MarketplaceOffersService = {
      listOffers: vi.fn().mockResolvedValue({
        data: [
          {
            id: OFFER_ID,
            accountId: ACCOUNT_ID,
            integrationId: INTEGRATION_ID,
            integrationName: "Allegro Sandbox",
            integrationProvider: "ALLEGRO",
            externalOfferId: "7782606620",
            name: "Apple iPhone 17 Pro",
            externalSku: "SKU-IPHONE-17",
            ean: null,
            priceGross: "9990.00",
            currency: "PLN",
            availableStock: 10,
            publicationStatus: "ACTIVE",
            lastFetchedAt: "2026-11-28T12:00:00.000Z",
            linkedVariant: null,
          },
        ],
        summary: { total: 1, linked: 0, unlinked: 1 },
        pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
      }),
      syncOffers: vi.fn().mockResolvedValue({
        integrationId: INTEGRATION_ID,
        outboxEventId: "550e8400-e29b-41d4-a716-446655440099",
        status: "ENQUEUED",
      }),
      pairOffer: vi.fn().mockResolvedValue({ listingId: LISTING_ID }),
      unpairOffer: vi.fn().mockResolvedValue(undefined),
      autoPairOffers: vi.fn().mockResolvedValue({
        evaluatedCount: 1,
        pairedBySku: 1,
        pairedByEan: 0,
        createdProducts: 0,
        skippedAlreadyLinked: 0,
        unmatchedCount: 0,
        conflictCount: 0,
        conflicts: [],
      }),
    };

    const app = await ctx.createApp({ marketplaceOffers: service });

    const readOnlyToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["products:read", "integrations:read"],
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/marketplace-offers",
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().summary.unlinked).toBe(1);

    const syncRes = await app.inject({
      method: "POST",
      url: `/api/v1/integrations/${INTEGRATION_ID}/marketplace-offers/sync`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(syncRes.statusCode).toBe(202);

    const deniedPairRes = await app.inject({
      method: "POST",
      url: `/api/v1/marketplace-offers/${OFFER_ID}/pair`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: { variantId: VARIANT_ID },
    });
    expect(deniedPairRes.statusCode).toBe(403);

    const writeToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["products:write"],
    });

    const pairRes = await app.inject({
      method: "POST",
      url: `/api/v1/marketplace-offers/${OFFER_ID}/pair`,
      headers: { authorization: `Bearer ${writeToken}` },
      payload: { variantId: VARIANT_ID, syncStockEnabled: true },
    });
    expect(pairRes.statusCode).toBe(200);
    expect(pairRes.json().listingId).toBe(LISTING_ID);

    const autoPairRes = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/auto-pair",
      headers: { authorization: `Bearer ${writeToken}` },
      payload: { matchBySku: true, matchByEan: true },
    });
    expect(autoPairRes.statusCode).toBe(200);
    expect(autoPairRes.json().pairedBySku).toBe(1);

    const unpairRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/marketplace-offers/${OFFER_ID}/pair`,
      headers: { authorization: `Bearer ${writeToken}` },
    });
    expect(unpairRes.statusCode).toBe(204);

    await app.close();
  });
});
