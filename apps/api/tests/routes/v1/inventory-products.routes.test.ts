import { describe, it, expect, vi } from "vitest";
import {
  InventoryMovementType,
  InventoryReferenceType,
  ProductStatus,
  ProductStockStatus,
} from "@openbase/contracts";
import type { ProductsService } from "../../../src/services/products.service";
import type { InventoryService } from "../../../src/services/inventory.service";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440040";
const VARIANT_ID = "550e8400-e29b-41d4-a716-446655440050";

describe("Products and Inventory /api/v1 routes", () => {
  it("enforces scopes and creates/lists products, inventory adjustments, and reservations", async () => {
    const ctx = await createJwtTestContext();

    const variant = {
      id: VARIANT_ID,
      accountId: ACCOUNT_ID,
      productId: PRODUCT_ID,
      sku: "SKU-001",
      ean: "5901234567890",
      name: "Widget Red",
      priceGross: "49.99",
      purchasePriceGross: null,
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: 250,
      lengthMm: 100,
      widthMm: 80,
      heightMm: 50,
      attributes: {},
      aggregateRevision: 1,
      totalOnHand: 10,
      totalReserved: 0,
      totalUnreserved: 10,
      totalSellable: 10,
      plannedIncomingQuantity: 0,
      sold30d: 0,
      nearExpiryQuantity: 0,
      listingsCount: 0,
      usedInBundlesCount: 0,
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-28T12:00:00.000Z",
    };

    const productsService: ProductsService = {
      listProducts: vi.fn().mockResolvedValue({
        data: [
          {
            id: PRODUCT_ID,
            accountId: ACCOUNT_ID,
            name: "Widget",
            description: null,
            category: null,
            status: ProductStatus.ACTIVE,
            metadata: {},
            variants: [variant],
            linkedIntegrations: [],
            createdAt: "2026-11-28T12:00:00.000Z",
            updatedAt: "2026-11-28T12:00:00.000Z",
          },
        ],
        pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
      }),
      getProductDetail: vi.fn(),
      createProduct: vi.fn(),
      updateProduct: vi.fn(),
      bulkUpdateProductStatus: vi.fn().mockResolvedValue({
        updatedCount: 1,
        products: [
          {
            id: PRODUCT_ID,
            accountId: ACCOUNT_ID,
            name: "Widget",
            description: null,
            category: null,
            status: ProductStatus.ARCHIVED,
            metadata: {},
            variants: [variant],
            linkedIntegrations: [],
            createdAt: "2026-11-28T12:00:00.000Z",
            updatedAt: "2026-11-28T12:00:00.000Z",
          },
        ],
      }),
      duplicateProduct: vi.fn().mockResolvedValue({
        id: "550e8400-e29b-41d4-a716-446655440049",
        accountId: ACCOUNT_ID,
        name: "Widget (Copy)",
        description: null,
        category: null,
        status: ProductStatus.ACTIVE,
        metadata: {},
        variants: [{ ...variant, sku: "SKU-001-COPY", ean: null }],
        linkedIntegrations: [],
        createdAt: "2026-11-28T12:05:00.000Z",
        updatedAt: "2026-11-28T12:05:00.000Z",
      }),
      previewBulkEditProducts: vi.fn().mockResolvedValue({
        canEditCatalog: true,
        canEditStock: true,
        rows: [
          {
            productId: PRODUCT_ID,
            productName: "Widget",
            productStatus: ProductStatus.ACTIVE,
            variantId: VARIANT_ID,
            variantName: "Default",
            sku: "SKU-001",
            ean: "5901234567890",
            priceGross: "19.99",
            currency: "PLN",
            updatedAt: "2026-11-28T12:00:00.000Z",
            stockOnHand: 10,
            stockReserved: 0,
            stockVersion: 1,
          },
        ],
      }),
      bulkEditProducts: vi.fn().mockResolvedValue({
        replayed: false,
        updatedCount: 1,
        conflictCount: 0,
        errorCount: 0,
        results: [
          {
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            status: "UPDATED",
            latestValues: {
              sku: "SKU-001-NEW",
              ean: "5901234567890",
              priceGross: "24.99",
              currency: "PLN",
              updatedAt: "2026-11-28T12:10:00.000Z",
              stockOnHand: 15,
              stockVersion: 2,
            },
          },
        ],
      }),
      deleteProduct: vi.fn(),
      createVariant: vi.fn(),
      updateVariant: vi.fn(),
      deleteVariant: vi.fn(),
      createListing: vi.fn(),
      updateListing: vi.fn(),
      deleteListing: vi.fn(),
    };

    const inventoryService: InventoryService = {
      listInventoryLevels: vi.fn().mockResolvedValue({
        data: [],
        pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
      }),
      adjustStock: vi.fn().mockResolvedValue({
        level: {
          id: "550e8400-e29b-41d4-a716-446655440060",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          productId: PRODUCT_ID,
          productName: "Widget",
          variantName: "Widget Red",
          sku: "SKU-001",
          ean: "5901234567890",
          onHand: 10,
          reserved: 0,
          unreserved: 10,
          sellable: 10,
          stockVersion: 1,
          aggregateRevision: 1,
          updatedAt: "2026-11-28T12:00:00.000Z",
        },
        movement: {
          id: "550e8400-e29b-41d4-a716-446655440070",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sku: "SKU-001",
          type: InventoryMovementType.RECEIPT,
          deltaOnHand: 10,
          deltaReserved: 0,
          resultingOnHand: 10,
          resultingReserved: 0,
          resultingStockVersion: 1,
          resultingAggregateRevision: 1,
          reason: "Initial receipt",
          referenceType: InventoryReferenceType.MANUAL,
          referenceId: null,
          actorId: "user-1",
          actorType: "USER",
          createdAt: "2026-11-28T12:00:00.000Z",
        },
        replayed: false,
      }),
      bulkAdjustStock: vi.fn().mockResolvedValue({
        replayed: false,
        appliedCount: 1,
        conflictCount: 1,
        errorCount: 0,
        results: [
          {
            variantId: VARIANT_ID,
            status: "APPLIED",
          },
          {
            variantId: "550e8400-e29b-41d4-a716-446655440059",
            status: "CONFLICT",
            error: "Stale stockVersion",
          },
        ],
      }),
      listInventoryMovements: vi.fn(),
      listInventoryReservations: vi.fn().mockResolvedValue({
        data: [
          {
            id: "550e8400-e29b-41d4-a716-446655440080",
            accountId: ACCOUNT_ID,
            orderId: "550e8400-e29b-41d4-a716-446655440081",
            orderItemId: "550e8400-e29b-41d4-a716-446655440082",
            externalOrderId: "ORD-1001",
            orderStatus: "PAID",
            variantId: VARIANT_ID,
            quantity: 2,
            status: "ACTIVE",
            createdAt: "2026-11-28T12:00:00.000Z",
            updatedAt: "2026-11-28T12:00:00.000Z",
          },
        ],
      }),
      listInventoryLots: vi.fn().mockResolvedValue({
        data: [
          {
            id: "550e8400-e29b-41d4-a716-446655440090",
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            sourceMovementId: "550e8400-e29b-41d4-a716-446655440070",
            isInherited: false,
            receivedAt: "2026-11-28T12:00:00.000Z",
            expiresAt: "2027-01-15",
            initialQuantity: 10,
            remainingQuantity: 10,
            createdAt: "2026-11-28T12:00:00.000Z",
            updatedAt: "2026-11-28T12:00:00.000Z",
          },
        ],
      }),
      triggerInventorySync: vi.fn(),
    };

    const app = await ctx.createApp({
      products: productsService,
      inventory: inventoryService,
    });

    const deniedToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["orders:read"],
    });
    const deniedRes = await app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: { authorization: `Bearer ${deniedToken}` },
    });
    expect(deniedRes.statusCode).toBe(403);

    const token = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: [
        "products:read",
        "products:write",
        "inventory:read",
        "inventory:write",
      ],
    });

    const reservationsRes = await app.inject({
      method: "GET",
      url: `/api/v1/inventory/reservations?variantId=${VARIANT_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(reservationsRes.statusCode).toBe(200);
    expect(reservationsRes.json().data).toHaveLength(1);
    expect(reservationsRes.json().data[0].externalOrderId).toBe("ORD-1001");

    const prodRes = await app.inject({
      method: "GET",
      url: `/api/v1/products?stockStatus=${ProductStockStatus.LOW_STOCK}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(prodRes.statusCode).toBe(200);
    expect(prodRes.json().data[0].variants[0].sku).toBe("SKU-001");
    expect(productsService.listProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        stockStatus: ProductStockStatus.LOW_STOCK,
      }),
    );

    const dupRes = await app.inject({
      method: "POST",
      url: `/api/v1/products/${PRODUCT_ID}/duplicate`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(dupRes.statusCode).toBe(201);
    expect(dupRes.json().variants[0].sku).toBe("SKU-001-COPY");

    const bulkStatusRes = await app.inject({
      method: "POST",
      url: "/api/v1/products/bulk-status",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productIds: [PRODUCT_ID],
        status: ProductStatus.ARCHIVED,
      },
    });
    expect(bulkStatusRes.statusCode).toBe(200);
    expect(bulkStatusRes.json().updatedCount).toBe(1);

    const adjRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/adjustments",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "adj-key-1",
      },
      payload: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: "RECEIPT",
        delta: 10,
        reason: "Initial receipt",
      },
    });
    expect(adjRes.statusCode).toBe(200);
    expect(adjRes.json().level.sellable).toBe(10);

    const bulkAdjRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/adjustments/bulk",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "bulk-adj-1",
      },
      payload: {
        items: [
          {
            mode: "DELTA",
            variantId: VARIANT_ID,
            movementType: "RECEIPT",
            delta: 5,
            reason: "Restock",
          },
          {
            mode: "SET",
            variantId: "550e8400-e29b-41d4-a716-446655440059",
            quantity: 20,
            expectedStockVersion: 0,
            reason: "Cycle count",
          },
        ],
      },
    });
    expect(bulkAdjRes.statusCode).toBe(200);
    expect(bulkAdjRes.json().appliedCount).toBe(1);
    expect(bulkAdjRes.json().conflictCount).toBe(1);

    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/products/bulk-edit/preview",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productIds: [PRODUCT_ID],
      },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().rows).toHaveLength(1);
    expect(previewRes.json().canEditCatalog).toBe(true);
    expect(previewRes.json().canEditStock).toBe(true);

    const bulkEditRes = await app.inject({
      method: "POST",
      url: "/api/v1/products/bulk-edit",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "bulk-edit-key-1",
      },
      payload: {
        reason: "Price & stock update",
        rows: [
          {
            productId: PRODUCT_ID,
            variantId: VARIANT_ID,
            expectedUpdatedAt: "2026-11-28T12:00:00.000Z",
            sku: "SKU-001-NEW",
            priceGross: 24.99,
            stockQuantity: 15,
            expectedStockVersion: 1,
          },
        ],
      },
    });
    expect(bulkEditRes.statusCode).toBe(200);
    expect(bulkEditRes.json().updatedCount).toBe(1);
    expect(productsService.bulkEditProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        reason: "Price & stock update",
      }),
      "bulk-edit-key-1",
    );

    await app.close();
  });

  it("propagates 409 stock version conflict and 422 idempotency mismatch", async () => {
    const ctx = await createJwtTestContext();
    const inventoryService: InventoryService = {
      listInventoryLevels: vi.fn(),
      adjustStock: vi
        .fn()
        .mockRejectedValueOnce(new ConflictError("Stale stockVersion"))
        .mockRejectedValueOnce(
          new UnprocessableEntityError("Idempotency key reused"),
        ),
      bulkAdjustStock: vi.fn(),
      listInventoryMovements: vi.fn().mockResolvedValue({
        data: [
          {
            id: "550e8400-e29b-41d4-a716-446655440071",
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            sku: "SKU-001",
            type: InventoryMovementType.OPENING_BALANCE,
            deltaOnHand: 10,
            deltaReserved: 0,
            resultingOnHand: 10,
            resultingReserved: 0,
            resultingStockVersion: 1,
            resultingAggregateRevision: 1,
            expiresAt: null,
            reason: "Opening balance on product creation",
            referenceType: InventoryReferenceType.MANUAL,
            referenceId: null,
            actorId: "user-1",
            actorType: "USER",
            createdAt: "2026-12-01T12:00:00.000Z",
          },
        ],
        pageInfo: { nextCursor: null, hasMore: false, limit: 20 },
      }),
      listInventoryReservations: vi.fn(),
      triggerInventorySync: vi.fn(),
    };

    const app = await ctx.createApp({ inventory: inventoryService });
    const token = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["inventory:write"],
    });

    const conflictRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/adjustments",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        mode: "SET",
        variantId: VARIANT_ID,
        quantity: 5,
        expectedStockVersion: 0,
        reason: "Cycle count",
      },
    });
    expect(conflictRes.statusCode).toBe(409);

    const mismatchRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/adjustments",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "dup-key",
      },
      payload: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: "ADJUSTMENT",
        delta: 2,
        reason: "Mismatch",
      },
    });
    expect(mismatchRes.statusCode).toBe(422);

    const listingId = "550e8400-e29b-41d4-a716-446655440091";
    const integrationId = "550e8400-e29b-41d4-a716-446655440010";
    vi.mocked(inventoryService.triggerInventorySync).mockResolvedValueOnce({
      integrationId,
      enqueuedListings: 1,
    });

    const syncRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/sync",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        integrationId,
        listingIds: [listingId],
      },
    });
    expect(syncRes.statusCode).toBe(202);
    expect(inventoryService.triggerInventorySync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        integrationId,
        listingIds: [listingId],
      }),
    );

    await app.close();
  });

  it("supports variant CRUD endpoints and propagates 409 conflicts", async () => {
    const ctx = await createJwtTestContext();
    const createdVariant = {
      id: "550e8400-e29b-41d4-a716-446655440055",
      accountId: ACCOUNT_ID,
      productId: PRODUCT_ID,
      sku: "SKU-BLK-M",
      ean: "5901234567899",
      name: "Black / M",
      imageUrl: null,
      priceGross: "129.99",
      purchasePriceGross: null,
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: 220,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 20,
      attributes: {
        color: { name: "Color", value: "Black" },
        size: { name: "Size", value: "M" },
      },
      aggregateRevision: 1,
      totalOnHand: 25,
      totalReserved: 0,
      totalUnreserved: 25,
      totalSellable: 25,
      plannedIncomingQuantity: 0,
      sold30d: 0,
      nearExpiryQuantity: 0,
      listingsCount: 0,
      usedInBundlesCount: 0,
      createdAt: "2026-12-01T12:00:00.000Z",
      updatedAt: "2026-12-01T12:00:00.000Z",
    };

    const productsService: ProductsService = {
      listProducts: vi.fn(),
      getProductDetail: vi.fn(),
      createProduct: vi.fn(),
      updateProduct: vi.fn(),
      bulkUpdateProductStatus: vi.fn(),
      previewBulkEditProducts: vi.fn(),
      bulkEditProducts: vi.fn(),
      duplicateProduct: vi.fn(),
      deleteProduct: vi.fn(),
      createVariant: vi.fn().mockResolvedValue(createdVariant),
      updateVariant: vi
        .fn()
        .mockResolvedValue({ ...createdVariant, priceGross: "139.99" }),
      deleteVariant: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(
          new ConflictError(
            "Cannot delete the last remaining variant of a product. Archive or delete the product instead.",
          ),
        ),
      createListing: vi.fn(),
      updateListing: vi.fn(),
      deleteListing: vi.fn(),
    };

    const app = await ctx.createApp({ products: productsService });
    const token = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["products:read", "products:write"],
    });

    const createRes = await app.inject({
      method: "POST",
      url: `/api/v1/products/${PRODUCT_ID}/variants`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: "Black / M",
        sku: "SKU-BLK-M",
        ean: "5901234567899",
        priceGross: 129.99,
        currency: "PLN",
        vatRate: 23,
        weightGrams: 220,
        lengthMm: 300,
        widthMm: 200,
        heightMm: 20,
        attributes: {
          color: { name: "Color", value: "Black" },
          size: { name: "Size", value: "M" },
        },
        initialStock: 25,
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().sku).toBe("SKU-BLK-M");
    expect(productsService.createVariant).toHaveBeenCalledWith(
      expect.anything(),
      PRODUCT_ID,
      expect.objectContaining({ sku: "SKU-BLK-M", initialStock: 25 }),
    );

    const updateRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${PRODUCT_ID}/variants/${createdVariant.id}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { priceGross: 139.99 },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json().priceGross).toBe("139.99");

    const delOkRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/products/${PRODUCT_ID}/variants/${createdVariant.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(delOkRes.statusCode).toBe(204);

    const delLastRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/products/${PRODUCT_ID}/variants/${VARIANT_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(delLastRes.statusCode).toBe(409);

    await app.close();
  });

  it("supports nearExpiryOnly filtering, inventory lots listing, and expiresAt validation on stock adjustments", async () => {
    const ctx = await createJwtTestContext();

    const productsService: ProductsService = {
      listProducts: vi.fn().mockResolvedValue({
        data: [],
        pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
        summary: { nearExpiryProductsCount: 2, nearExpiryVariantsCount: 3 },
      }),
      getProductDetail: vi.fn(),
      createProduct: vi.fn(),
      updateProduct: vi.fn(),
      bulkUpdateProductStatus: vi.fn(),
      previewBulkEditProducts: vi.fn(),
      bulkEditProducts: vi.fn(),
      duplicateProduct: vi.fn(),
      deleteProduct: vi.fn(),
      createVariant: vi.fn(),
      updateVariant: vi.fn(),
      deleteVariant: vi.fn(),
      createListing: vi.fn(),
      updateListing: vi.fn(),
      deleteListing: vi.fn(),
    };

    const inventoryService: InventoryService = {
      listInventoryLevels: vi.fn(),
      adjustStock: vi.fn().mockResolvedValue({
        level: {
          id: "550e8400-e29b-41d4-a716-446655440060",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          productId: PRODUCT_ID,
          productName: "Milk",
          variantName: "1L",
          sku: "SKU-001",
          ean: null,
          onHand: 15,
          reserved: 0,
          unreserved: 15,
          sellable: 15,
          stockVersion: 2,
          aggregateRevision: 2,
          updatedAt: "2026-12-03T12:00:00.000Z",
        },
        movement: {
          id: "550e8400-e29b-41d4-a716-446655440070",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sku: "SKU-001",
          type: InventoryMovementType.RECEIPT,
          deltaOnHand: 5,
          deltaReserved: 0,
          resultingOnHand: 15,
          resultingReserved: 0,
          resultingStockVersion: 2,
          resultingAggregateRevision: 2,
          expiresAt: "2027-01-20",
          reason: "Fresh batch",
          referenceType: InventoryReferenceType.MANUAL,
          referenceId: null,
          actorId: "user-1",
          actorType: "USER",
          createdAt: "2026-12-03T12:00:00.000Z",
        },
        replayed: false,
      }),
      bulkAdjustStock: vi.fn(),
      listInventoryMovements: vi.fn().mockResolvedValue({
        data: [
          {
            id: "550e8400-e29b-41d4-a716-446655440071",
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            sku: "SKU-001",
            type: InventoryMovementType.OPENING_BALANCE,
            deltaOnHand: 10,
            deltaReserved: 0,
            resultingOnHand: 10,
            resultingReserved: 0,
            resultingStockVersion: 1,
            resultingAggregateRevision: 1,
            expiresAt: null,
            reason: "Opening balance on product creation",
            referenceType: InventoryReferenceType.MANUAL,
            referenceId: null,
            actorId: "user-1",
            actorType: "USER",
            createdAt: "2026-12-01T12:00:00.000Z",
          },
        ],
        pageInfo: { nextCursor: null, hasMore: false, limit: 20 },
      }),
      listInventoryReservations: vi.fn(),
      listInventoryLots: vi.fn().mockResolvedValue({
        data: [
          {
            id: "550e8400-e29b-41d4-a716-446655440090",
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            sourceMovementId: null,
            isInherited: true,
            receivedAt: "2026-11-01T12:00:00.000Z",
            expiresAt: null,
            initialQuantity: 10,
            remainingQuantity: 10,
            createdAt: "2026-12-01T12:00:00.000Z",
            updatedAt: "2026-12-01T12:00:00.000Z",
          },
          {
            id: "550e8400-e29b-41d4-a716-446655440091",
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            sourceMovementId: "550e8400-e29b-41d4-a716-446655440070",
            isInherited: false,
            receivedAt: "2026-12-03T12:00:00.000Z",
            expiresAt: "2027-01-20",
            initialQuantity: 5,
            remainingQuantity: 5,
            createdAt: "2026-12-03T12:00:00.000Z",
            updatedAt: "2026-12-03T12:00:00.000Z",
          },
        ],
      }),
      triggerInventorySync: vi.fn(),
    };

    const app = await ctx.createApp({
      products: productsService,
      inventory: inventoryService,
    });
    const token = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      scopes: ["products:read", "inventory:read", "inventory:write"],
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/products?nearExpiryOnly=true",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().summary).toEqual({
      nearExpiryProductsCount: 2,
      nearExpiryVariantsCount: 3,
    });
    expect(productsService.listProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ nearExpiryOnly: true }),
    );

    const lotsRes = await app.inject({
      method: "GET",
      url: `/api/v1/inventory/lots?variantId=${VARIANT_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(lotsRes.statusCode).toBe(200);
    expect(lotsRes.json().data).toHaveLength(2);
    expect(lotsRes.json().data[0].isInherited).toBe(true);
    expect(lotsRes.json().data[1].expiresAt).toBe("2027-01-20");

    const movementsRes = await app.inject({
      method: "GET",
      url: `/api/v1/inventory/movements?variantId=${VARIANT_ID}&limit=20`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(movementsRes.statusCode).toBe(200);
    expect(movementsRes.json().data).toHaveLength(1);
    expect(movementsRes.json().data[0].actorType).toBe("USER");

    const adjustRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/adjustments",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.RECEIPT,
        delta: 5,
        expiresAt: "2027-01-20",
        reason: "Fresh batch",
      },
    });
    expect(adjustRes.statusCode).toBe(200);
    expect(adjustRes.json().movement.expiresAt).toBe("2027-01-20");

    const invalidDateRes = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/adjustments",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.RECEIPT,
        delta: 5,
        expiresAt: "not-a-date",
        reason: "Invalid date",
      },
    });
    expect(invalidDateRes.statusCode).toBe(400);

    const bundleKindRes = await app.inject({
      method: "GET",
      url: "/api/v1/products?kind=BUNDLE",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(bundleKindRes.statusCode).toBe(200);
    expect(productsService.listProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: "BUNDLE" }),
    );

    const standardKindRes = await app.inject({
      method: "GET",
      url: "/api/v1/products?kind=STANDARD",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(standardKindRes.statusCode).toBe(200);
    expect(productsService.listProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: "STANDARD" }),
    );

    const invalidKindRes = await app.inject({
      method: "GET",
      url: "/api/v1/products?kind=INVALID",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(invalidKindRes.statusCode).toBe(400);

    await app.close();
  });
});
