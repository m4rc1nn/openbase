import { describe, it, expect, vi } from "vitest";
import {
  MarketplaceOfferSyncRunStatus,
  OfferSyncStatus,
} from "@openbase/contracts";
import type { MarketplaceOffersService } from "../../../src/services/marketplace-offers.service";
import { createJwtTestContext } from "./test-helpers";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440010";
const OFFER_ID = "550e8400-e29b-41d4-a716-446655440081";
const OFFER_ID_2 = "550e8400-e29b-41d4-a716-446655440082";
const VARIANT_ID = "550e8400-e29b-41d4-a716-446655440051";
const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440041";
const LISTING_ID = "550e8400-e29b-41d4-a716-446655440091";
const SYNC_RUN_ID = "550e8400-e29b-41d4-a716-446655440099";

describe("Marketplace Offers /api/v1/marketplace-offers routes", () => {
  it("lists offers with sync diagnostics, polls durable sync runs, and executes pairing & bulk unpair with RBAC", async () => {
    const ctx = await createJwtTestContext();
    const syncRun = {
      id: SYNC_RUN_ID,
      accountId: ACCOUNT_ID,
      integrationId: INTEGRATION_ID,
      status: MarketplaceOfferSyncRunStatus.RUNNING,
      fetchedCount: 12,
      processedCount: 12,
      failedCount: 0,
      lastProcessedCursor: "12",
      startedAt: "2026-11-28T12:00:00.000Z",
      completedAt: null,
      error: null,
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-28T12:00:05.000Z",
    };

    const offerDetail = {
      id: OFFER_ID,
      accountId: ACCOUNT_ID,
      integrationId: INTEGRATION_ID,
      integrationName: "Allegro Sandbox",
      integrationProvider: "ALLEGRO",
      externalOfferId: "7782606620",
      externalUrl: "https://allegro.pl.allegrosandbox.pl/oferta/7782606620",
      name: "Apple iPhone 17 Pro",
      externalSku: "SKU-IPHONE-17",
      ean: "5901234567890",
      priceGross: "9990.00",
      currency: "PLN",
      availableStock: 10,
      publicationStatus: "ACTIVE",
      lastFetchedAt: "2026-11-28T12:00:00.000Z",
      createdAt: "2026-11-28T11:00:00.000Z",
      updatedAt: "2026-11-28T12:00:00.000Z",
      rawData: { categoryId: "165" },
      linkedVariant: {
        listingId: LISTING_ID,
        variantId: VARIANT_ID,
        productId: PRODUCT_ID,
        productName: "Apple iPhone 17 Pro",
        variantName: "256GB Silver",
        sku: "SKU-IPHONE-17",
        ean: "5901234567890",
        syncStockEnabled: true,
        maxPublishedStock: null,
        requestedVersion: 2,
        lastSyncedStock: 10,
        lastSyncedVersion: 1,
        lastSyncedAt: "2026-11-28T11:55:00.000Z",
        lastSyncError: null,
        syncStatus: OfferSyncStatus.PENDING,
      },
    };

    const service: MarketplaceOffersService = {
      listOffers: vi.fn().mockResolvedValue({
        data: [
          {
            id: offerDetail.id,
            accountId: offerDetail.accountId,
            integrationId: offerDetail.integrationId,
            integrationName: offerDetail.integrationName,
            integrationProvider: offerDetail.integrationProvider,
            externalOfferId: offerDetail.externalOfferId,
            externalUrl: offerDetail.externalUrl,
            name: offerDetail.name,
            externalSku: offerDetail.externalSku,
            ean: offerDetail.ean,
            priceGross: offerDetail.priceGross,
            currency: offerDetail.currency,
            availableStock: offerDetail.availableStock,
            publicationStatus: offerDetail.publicationStatus,
            lastFetchedAt: offerDetail.lastFetchedAt,
            linkedVariant: offerDetail.linkedVariant,
          },
        ],
        summary: {
          total: 2,
          linked: 1,
          unlinked: 1,
          syncPending: 1,
          syncFailed: 0,
        },
        pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
      }),
      getOfferDetail: vi.fn().mockResolvedValue(offerDetail),
      syncOffers: vi.fn().mockResolvedValue(syncRun),
      listSyncRuns: vi.fn().mockResolvedValue({ data: [syncRun] }),
      getSyncRun: vi.fn().mockResolvedValue(syncRun),
      pairOffer: vi.fn().mockResolvedValue({ listingId: LISTING_ID }),
      unpairOffer: vi.fn().mockResolvedValue(undefined),
      bulkUnpairOffers: vi.fn().mockResolvedValue({
        unpairedCount: 1,
        skippedCount: 1,
        results: [
          { offerId: OFFER_ID, status: "UNPAIRED" },
          { offerId: OFFER_ID_2, status: "NOT_LINKED" },
        ],
      }),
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
      bulkPairOffers: vi.fn().mockResolvedValue({
        linkedCount: 1,
        alreadyLinkedCount: 0,
        conflictCount: 1,
        failedCount: 0,
        stockInitialized: true,
        initializedFromOfferId: OFFER_ID,
        results: [
          { offerId: OFFER_ID, status: "linked", listingId: LISTING_ID },
          {
            offerId: OFFER_ID_2,
            status: "conflict",
            reason: "Offer is already linked to another variant.",
          },
        ],
      }),
    };

    const app = await ctx.createApp({ marketplaceOffers: service });

    const readOnlyToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["products:read", "integrations:read"],
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/marketplace-offers?syncStatus=PENDING&publicationStatus=ACTIVE",
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().summary.syncPending).toBe(1);
    expect(service.listOffers).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        syncStatus: OfferSyncStatus.PENDING,
        publicationStatus: "ACTIVE",
      }),
    );

    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/marketplace-offers/${OFFER_ID}`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().externalUrl).toContain("allegrosandbox.pl");
    expect(detailRes.json().linkedVariant.syncStatus).toBe("PENDING");

    const syncRes = await app.inject({
      method: "POST",
      url: `/api/v1/integrations/${INTEGRATION_ID}/marketplace-offers/sync`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(syncRes.statusCode).toBe(202);
    expect(syncRes.json().id).toBe(SYNC_RUN_ID);

    const listRunsRes = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/${INTEGRATION_ID}/marketplace-offers/sync`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(listRunsRes.statusCode).toBe(200);
    expect(listRunsRes.json().data).toHaveLength(1);

    const getRunRes = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/${INTEGRATION_ID}/marketplace-offers/sync/${SYNC_RUN_ID}`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
    });
    expect(getRunRes.statusCode).toBe(200);
    expect(getRunRes.json().fetchedCount).toBe(12);

    const deniedBulkUnpair = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/bulk-unpair",
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: { offerIds: [OFFER_ID] },
    });
    expect(deniedBulkUnpair.statusCode).toBe(403);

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

    const autoPairRes = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/auto-pair",
      headers: { authorization: `Bearer ${writeToken}` },
      payload: {
        offerIds: [OFFER_ID],
        matchBySku: true,
        matchByEan: true,
      },
    });
    expect(autoPairRes.statusCode).toBe(200);
    expect(service.autoPairOffers).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ offerIds: [OFFER_ID] }),
    );

    const bulkUnpairRes = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/bulk-unpair",
      headers: { authorization: `Bearer ${writeToken}` },
      payload: { offerIds: [OFFER_ID, OFFER_ID_2] },
    });
    expect(bulkUnpairRes.statusCode).toBe(200);
    expect(bulkUnpairRes.json().unpairedCount).toBe(1);
    expect(bulkUnpairRes.json().skippedCount).toBe(1);

    const deniedBulkPairStock = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/bulk-pair",
      headers: { authorization: `Bearer ${writeToken}` },
      payload: {
        variantId: VARIANT_ID,
        offerIds: [OFFER_ID, OFFER_ID_2],
        initializeLocalStockFromOfferId: OFFER_ID,
        idempotencyKey: "bulk-pair-key-1",
      },
    });
    expect(deniedBulkPairStock.statusCode).toBe(403);

    const inventoryWriteToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["products:write", "inventory:write"],
    });
    const bulkPairRes = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/bulk-pair",
      headers: { authorization: `Bearer ${inventoryWriteToken}` },
      payload: {
        variantId: VARIANT_ID,
        offerIds: [OFFER_ID, OFFER_ID_2],
        syncStockEnabled: true,
        initializeLocalStockFromOfferId: OFFER_ID,
        idempotencyKey: "bulk-pair-key-1",
      },
    });
    expect(bulkPairRes.statusCode).toBe(200);
    expect(bulkPairRes.json().linkedCount).toBe(1);
    expect(bulkPairRes.json().conflictCount).toBe(1);
    expect(bulkPairRes.json().stockInitialized).toBe(true);

    const unpairRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/marketplace-offers/${OFFER_ID}/pair`,
      headers: { authorization: `Bearer ${writeToken}` },
    });
    expect(unpairRes.statusCode).toBe(204);

    await app.close();
  });
});
