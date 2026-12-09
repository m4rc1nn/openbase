import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@openbase/authorization";
import type * as DatabaseModule from "@openbase/database";
import {
  inventoryReservations,
  orderItems,
  orders,
  orderStatusHistory,
  shipments,
  type DbClient,
} from "@openbase/database";
import { ForbiddenError } from "../../src/lib/errors/domain-errors";

const { enqueueSyncMock } = vi.hoisted(() => ({
  enqueueSyncMock: vi.fn(),
}));

vi.mock("@openbase/database", async (importOriginal) => {
  const actual = await importOriginal<typeof DatabaseModule>();
  return {
    ...actual,
    enqueueListingInventorySyncsForVariantInTx: enqueueSyncMock,
  };
});

import { createDrizzleProductsService } from "../../src/services/products.service";
import { createDrizzleOrdersService } from "../../src/services/orders.service";

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440000",
  actorId: "user-1",
  actorType: "user",
  role: "admin",
  scopes: ["products:read", "products:write", "orders:read", "orders:write"],
};

const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440040";
const VARIANT_ID = "550e8400-e29b-41d4-a716-446655440050";
const LISTING_ID = "550e8400-e29b-41d4-a716-446655440060";
const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440070";

describe("Feature flag gating in ProductsService", () => {
  it("rejects purchasePriceGross writes with ForbiddenError when FEATURE_PURCHASE_COST is disabled", async () => {
    const service = createDrizzleProductsService({} as DbClient, {
      getFeatureFlags: () => ({ offerMaxStock: false, purchaseCost: false }),
    });

    await expect(
      service.createProduct(AUTH, {
        name: "Test Product",
        variants: [
          {
            sku: "SKU-1",
            name: "Default",
            priceGross: 50,
            purchasePriceGross: 25,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      service.createVariant(AUTH, PRODUCT_ID, {
        sku: "SKU-2",
        name: "V2",
        priceGross: 50,
        purchasePriceGross: 25,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      service.updateVariant(AUTH, PRODUCT_ID, VARIANT_ID, {
        purchasePriceGross: 25,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects maxPublishedStock writes with ForbiddenError when FEATURE_OFFER_MAX_STOCK is disabled", async () => {
    const service = createDrizzleProductsService({} as DbClient, {
      getFeatureFlags: () => ({ offerMaxStock: false, purchaseCost: false }),
    });

    await expect(
      service.updateListing(AUTH, VARIANT_ID, LISTING_ID, {
        maxPublishedStock: 5,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("bumps variant inventory revision and enqueues sync when maxPublishedStock changes and syncStockEnabled is true", async () => {
    enqueueSyncMock.mockReset();
    enqueueSyncMock.mockResolvedValue(1);

    const now = new Date("2026-12-08T10:00:00.000Z");
    const existingListing = {
      id: LISTING_ID,
      accountId: AUTH.accountId,
      variantId: VARIANT_ID,
      integrationId: INTEGRATION_ID,
      externalOfferId: "OFF-1",
      externalSku: "SKU-1",
      syncStockEnabled: true,
      maxPublishedStock: null,
      requestedVersion: 1,
      lastSyncedVersion: 1,
      lastSyncedStock: 100,
      lastSyncedAt: now,
      lastSyncError: null,
      createdAt: now,
      updatedAt: now,
    };

    const updatedListing = {
      ...existingListing,
      maxPublishedStock: 5,
    };

    const selectResults: unknown[][] = [
      [existingListing],
      [{ name: "Allegro", provider: "ALLEGRO" }],
    ];

    const mockTx = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => ({
            for: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectResults.shift() ?? []),
              ),
            limit: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectResults.shift() ?? []),
              ),
          })),
        }),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([updatedListing]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoUpdate: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ revision: 2 }]),
          }),
        }),
      }),
    };

    const mockDb = {
      transaction: vi.fn(async (cb: (tx: typeof mockTx) => Promise<unknown>) =>
        cb(mockTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleProductsService(mockDb, {
      getFeatureFlags: () => ({ offerMaxStock: true, purchaseCost: false }),
    });

    const result = await service.updateListing(AUTH, VARIANT_ID, LISTING_ID, {
      maxPublishedStock: 5,
    });

    expect(result.maxPublishedStock).toBe(5);
    expect(enqueueSyncMock).toHaveBeenCalledWith(
      mockTx,
      AUTH.accountId,
      VARIANT_ID,
      2,
    );
  });

  it("bumps variant inventory revision and enqueues sync when syncStockEnabled transitions from false to true", async () => {
    enqueueSyncMock.mockReset();
    enqueueSyncMock.mockResolvedValue(1);

    const now = new Date("2026-12-08T10:00:00.000Z");
    const existingListing = {
      id: LISTING_ID,
      accountId: AUTH.accountId,
      variantId: VARIANT_ID,
      integrationId: INTEGRATION_ID,
      externalOfferId: "OFF-1",
      externalSku: "SKU-1",
      syncStockEnabled: false,
      maxPublishedStock: 5,
      requestedVersion: 1,
      lastSyncedVersion: 1,
      lastSyncedStock: 15,
      lastSyncedAt: now,
      lastSyncError: null,
      createdAt: now,
      updatedAt: now,
    };

    const updatedListing = {
      ...existingListing,
      syncStockEnabled: true,
    };

    const selectResults: unknown[][] = [
      [existingListing],
      [{ name: "Allegro", provider: "ALLEGRO" }],
    ];

    const mockTx = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => ({
            for: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectResults.shift() ?? []),
              ),
            limit: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectResults.shift() ?? []),
              ),
          })),
        }),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([updatedListing]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoUpdate: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ revision: 2 }]),
          }),
        }),
      }),
    };

    const mockDb = {
      transaction: vi.fn(async (cb: (tx: typeof mockTx) => Promise<unknown>) =>
        cb(mockTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleProductsService(mockDb, {
      getFeatureFlags: () => ({ offerMaxStock: false, purchaseCost: false }),
    });

    const result = await service.updateListing(AUTH, VARIANT_ID, LISTING_ID, {
      syncStockEnabled: true,
    });

    expect(result.syncStockEnabled).toBe(true);
    expect(enqueueSyncMock).toHaveBeenCalledWith(
      mockTx,
      AUTH.accountId,
      VARIANT_ID,
      2,
    );
  });
});

describe("OrdersService purchase price snapshot vs variant fallback", () => {
  it("returns SNAPSHOT, VARIANT_FALLBACK, and null sources accurately in getOrderDetail", async () => {
    const now = new Date("2026-12-08T10:00:00.000Z");
    const orderRow = {
      id: "ord-1",
      accountId: AUTH.accountId,
      integrationId: INTEGRATION_ID,
      externalOrderId: "EXT-1",
      status: "PAID",
      paymentStatus: "PAID",
      customerName: "Jan Kowalski",
      customerEmail: "jan@example.com",
      customerPhone: null,
      deliveryAddress: {
        name: "Jan Kowalski",
        street: "ul. Testowa 1",
        city: "Warszawa",
        postalCode: "00-001",
        countryCode: "PL",
      },
      invoiceAddress: null,
      pickupPointId: null,
      totalGross: "150.00",
      currency: "PLN",
      metadata: {},
      externalCreatedAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const itemRows = [
      {
        id: "item-snap",
        orderId: "ord-1",
        sku: "SKU-SNAP",
        ean: null,
        name: "Item Snapshot",
        imageUrl: null,
        quantity: 1,
        unitPriceGross: "50.00",
        unitPurchasePriceGross: "20.00",
        unitPurchasePriceCurrency: "PLN",
        vatRate: "23.00",
        metadata: {},
        createdAt: now,
      },
      {
        id: "item-fallback",
        orderId: "ord-1",
        sku: "SKU-FALLBACK",
        ean: null,
        name: "Item Fallback",
        imageUrl: null,
        quantity: 1,
        unitPriceGross: "50.00",
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
        vatRate: "23.00",
        metadata: {},
        createdAt: now,
      },
      {
        id: "item-none",
        orderId: "ord-1",
        sku: "SKU-NONE",
        ean: null,
        name: "Item Without Cost",
        imageUrl: null,
        quantity: 1,
        unitPriceGross: "50.00",
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
        vatRate: "23.00",
        metadata: {},
        createdAt: now,
      },
    ];

    const reservationLinks = [
      {
        orderItemId: "item-fallback",
        variantId: VARIANT_ID,
        productId: PRODUCT_ID,
        purchasePriceGross: "30.00",
        currency: "PLN",
        status: "ACTIVE",
        updatedAt: now,
      },
    ];

    const makeChain = (table: unknown): unknown => {
      const resolveRows = () => {
        if (table === orders) return [orderRow];
        if (table === orderItems) return itemRows;
        if (table === orderStatusHistory) return [];
        if (table === shipments) return [];
        if (table === inventoryReservations) return reservationLinks;
        return [];
      };

      const chain: Record<string, unknown> = {
        from: (t: unknown) => makeChain(t),
        innerJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => Promise.resolve(resolveRows()),
        then: (resolve: (v: unknown[]) => unknown) =>
          Promise.resolve(resolveRows()).then(resolve),
      };
      return chain;
    };

    const mockDb = {
      select: vi.fn().mockImplementation(() => makeChain(null)),
    } as unknown as DbClient;

    const ordersService = createDrizzleOrdersService(mockDb);
    const detail = await ordersService.getOrderDetail(AUTH, "ord-1");

    expect(detail.items[0]).toMatchObject({
      id: "item-snap",
      unitPurchasePriceGross: "20.00",
      unitPurchasePriceCurrency: "PLN",
      purchasePriceSource: "SNAPSHOT",
    });
    expect(detail.items[1]).toMatchObject({
      id: "item-fallback",
      unitPurchasePriceGross: "30.00",
      unitPurchasePriceCurrency: "PLN",
      purchasePriceSource: "VARIANT_FALLBACK",
    });
    expect(detail.items[2]).toMatchObject({
      id: "item-none",
      unitPurchasePriceGross: null,
      unitPurchasePriceCurrency: null,
      purchasePriceSource: null,
    });
  });
});
