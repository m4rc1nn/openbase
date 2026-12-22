import { describe, it, expect, vi } from "vitest";
import { BulkEditEntityType, ProductStatus } from "@openbase/contracts";
import type { BulkEditSelectionsService } from "../../../src/services/bulk-edit/selections.service";
import type { BundlesService } from "../../../src/services/bundles/bundles.service";
import type { MarketplaceOffersService } from "../../../src/services/marketplace-offers.service";
import type { ProductsService } from "../../../src/services/products.service";
import type { OrdersService } from "../../../src/services/orders.service";
import { createJwtTestContext } from "./test-helpers";

const SELECTION_ID = "550e8400-e29b-41d4-a716-446655440099";
const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440040";
const VARIANT_ID = "550e8400-e29b-41d4-a716-446655440050";
const OFFER_ID = "550e8400-e29b-41d4-a716-446655440060";
const LISTING_ID = "550e8400-e29b-41d4-a716-446655440061";
const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440070";

describe("Global Bulk Edit & Selection /api/v1 routes", () => {
  it("creates and retrieves bulk-edit selections with RBAC enforcement", async () => {
    const ctx = await createJwtTestContext();

    const bulkEditSelectionsService: BulkEditSelectionsService = {
      createSelection: vi.fn().mockResolvedValue({
        id: SELECTION_ID,
        entityType: BulkEditEntityType.PRODUCTS,
        entityIds: [PRODUCT_ID],
        count: 1,
        expiresAt: "2026-12-22T22:00:00.000Z",
      }),
      getSelection: vi.fn().mockResolvedValue({
        id: SELECTION_ID,
        entityType: BulkEditEntityType.PRODUCTS,
        entityIds: [PRODUCT_ID],
        count: 1,
        expiresAt: "2026-12-22T22:00:00.000Z",
      }),
    };

    const app = await ctx.createApp({
      bulkEditSelections: bulkEditSelectionsService,
    });

    const forbiddenRes = await app.inject({
      method: "POST",
      url: "/api/v1/bulk-edit/selections",
      headers: {
        authorization: `Bearer ${await ctx.signUserToken({ scopes: ["orders:read"] })}`,
      },
      payload: {
        entityType: BulkEditEntityType.PRODUCTS,
        entityIds: [PRODUCT_ID],
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    const token = await ctx.signUserToken({ scopes: ["products:read"] });
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/bulk-edit/selections",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        entityType: BulkEditEntityType.PRODUCTS,
        entityIds: [PRODUCT_ID],
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json()).toMatchObject({
      id: SELECTION_ID,
      count: 1,
    });

    const getRes = await app.inject({
      method: "GET",
      url: `/api/v1/bulk-edit/selections/${SELECTION_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json()).toMatchObject({
      id: SELECTION_ID,
      entityIds: [PRODUCT_ID],
    });
  });

  it("supports coreProducts & selectionId on products bulk-edit routes", async () => {
    const ctx = await createJwtTestContext();

    const productsService = {
      listProducts: vi.fn().mockResolvedValue({
        data: [],
        pageInfo: {
          nextCursor: null,
          hasMore: false,
          limit: 500,
          totalCount: 0,
        },
      }),
      previewBulkEditProducts: vi.fn().mockResolvedValue({
        canEditCatalog: true,
        canEditStock: true,
        purchaseCostEnabled: false,
        totalProductsCount: 1,
        coreProducts: [
          {
            productId: PRODUCT_ID,
            name: "Coffee Arabica",
            category: "Coffee",
            description: null,
            imageUrl: null,
            status: ProductStatus.ACTIVE,
            variantCount: 1,
            singleVariantId: VARIANT_ID,
            singleVariantName: "1kg",
            singleVariantUpdatedAt: "2026-12-22T20:00:00.000Z",
            updatedAt: "2026-12-22T20:00:00.000Z",
          },
        ],
        rows: [],
      }),
      bulkEditProducts: vi.fn().mockResolvedValue({
        replayed: false,
        updatedCount: 1,
        conflictCount: 0,
        errorCount: 0,
        coreProductResults: [
          {
            productId: PRODUCT_ID,
            status: "UPDATED",
          },
        ],
        results: [],
      }),
    } as unknown as ProductsService;

    const ordersService = {
      listOrders: vi.fn().mockResolvedValue({
        data: [],
        pageInfo: {
          nextCursor: null,
          hasMore: false,
          limit: 500,
          totalCount: 0,
        },
      }),
    } as unknown as OrdersService;

    const app = await ctx.createApp({
      products: productsService,
      orders: ordersService,
    });

    const token = await ctx.signUserToken({
      scopes: ["products:read", "products:write", "orders:read"],
    });

    const listProductsRes = await app.inject({
      method: "GET",
      url: "/api/v1/products?limit=500",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listProductsRes.statusCode).toBe(200);
    expect(listProductsRes.json().pageInfo.totalCount).toBe(0);

    const listOrdersRes = await app.inject({
      method: "GET",
      url: "/api/v1/orders?limit=500",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listOrdersRes.statusCode).toBe(200);

    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/products/bulk-edit/preview",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        selectionId: SELECTION_ID,
        offset: 0,
        limit: 500,
      },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().coreProducts).toHaveLength(1);

    const saveRes = await app.inject({
      method: "POST",
      url: "/api/v1/products/bulk-edit",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "core-save-1",
      },
      payload: {
        coreProducts: [
          {
            productId: PRODUCT_ID,
            expectedUpdatedAt: "2026-12-22T20:00:00.000Z",
            name: "PalarniaX Coffee Arabica",
            syncSingleVariantName: true,
          },
        ],
      },
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.json().updatedCount).toBe(1);
    expect(saveRes.json().coreProductResults).toHaveLength(1);
  });

  it("handles sets and marketplace-offers bulk-edit routes with RBAC", async () => {
    const ctx = await createJwtTestContext();

    const bundlesService = {
      previewBulkEditSets: vi.fn().mockResolvedValue({
        canEditCatalog: true,
        totalCount: 1,
        rows: [
          {
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            name: "Gift Set",
            sku: "SET-01",
            ean: null,
            status: ProductStatus.ACTIVE,
            imageUrl: null,
            componentImageUrls: [],
            componentsCount: 2,
            updatedAt: "2026-12-22T20:00:00.000Z",
            variantUpdatedAt: "2026-12-22T20:00:00.000Z",
          },
        ],
      }),
      bulkEditSets: vi.fn().mockResolvedValue({
        replayed: false,
        updatedCount: 1,
        conflictCount: 0,
        errorCount: 0,
        results: [
          {
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            status: "UPDATED",
          },
        ],
      }),
    } as unknown as BundlesService;

    const offersService = {
      previewBulkEditOffers: vi.fn().mockResolvedValue({
        canEditOffers: true,
        offerMaxStockEnabled: true,
        totalCount: 1,
        rows: [
          {
            offerId: OFFER_ID,
            listingId: LISTING_ID,
            integrationId: INTEGRATION_ID,
            integrationName: "Allegro Main",
            integrationProvider: "ALLEGRO",
            externalOfferId: "123456",
            title: "Coffee 1kg",
            imageUrl: null,
            publicationStatus: "ACTIVE",
            linkedProductName: "Coffee Arabica",
            linkedVariantSku: "KAW-1K",
            syncStockEnabled: true,
            maxPublishedStock: 10,
            listingUpdatedAt: "2026-12-22T20:00:00.000Z",
            editable: true,
          },
        ],
      }),
      bulkEditOffers: vi.fn().mockResolvedValue({
        replayed: false,
        updatedCount: 1,
        conflictCount: 0,
        errorCount: 0,
        results: [
          {
            offerId: OFFER_ID,
            listingId: LISTING_ID,
            status: "UPDATED",
          },
        ],
      }),
    } as unknown as MarketplaceOffersService;

    const app = await ctx.createApp({
      bundles: bundlesService,
      marketplaceOffers: offersService,
    });

    const readOnlyToken = await ctx.signUserToken({
      scopes: ["products:read"],
    });
    const writeToken = await ctx.signUserToken({
      scopes: ["products:read", "products:write"],
    });

    const setsPreview = await app.inject({
      method: "POST",
      url: "/api/v1/bundles/bulk-edit/preview",
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: { productIds: [PRODUCT_ID] },
    });
    expect(setsPreview.statusCode).toBe(200);
    expect(setsPreview.json().rows).toHaveLength(1);

    const setsSaveForbidden = await app.inject({
      method: "POST",
      url: "/api/v1/bundles/bulk-edit",
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: {
        rows: [
          {
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            expectedUpdatedAt: "2026-12-22T20:00:00.000Z",
            expectedVariantUpdatedAt: "2026-12-22T20:00:00.000Z",
            name: "Gift Set v2",
          },
        ],
      },
    });
    expect(setsSaveForbidden.statusCode).toBe(403);

    const setsSave = await app.inject({
      method: "POST",
      url: "/api/v1/bundles/bulk-edit",
      headers: { authorization: `Bearer ${writeToken}` },
      payload: {
        rows: [
          {
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            expectedUpdatedAt: "2026-12-22T20:00:00.000Z",
            expectedVariantUpdatedAt: "2026-12-22T20:00:00.000Z",
            name: "Gift Set v2",
          },
        ],
      },
    });
    expect(setsSave.statusCode).toBe(200);
    expect(setsSave.json().updatedCount).toBe(1);

    const offersPreview = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/bulk-edit/preview",
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: { offerIds: [OFFER_ID] },
    });
    expect(offersPreview.statusCode).toBe(200);
    expect(offersPreview.json().rows).toHaveLength(1);

    const offersSave = await app.inject({
      method: "POST",
      url: "/api/v1/marketplace-offers/bulk-edit",
      headers: { authorization: `Bearer ${writeToken}` },
      payload: {
        rows: [
          {
            offerId: OFFER_ID,
            listingId: LISTING_ID,
            expectedListingUpdatedAt: "2026-12-22T20:00:00.000Z",
            syncStockEnabled: false,
            maxPublishedStock: null,
          },
        ],
      },
    });
    expect(offersSave.statusCode).toBe(200);
    expect(offersSave.json().updatedCount).toBe(1);
  });
});
