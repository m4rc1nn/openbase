import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@openbase/authorization";
import type * as DatabaseModule from "@openbase/database";
import {
  inventoryReservations,
  orderItems,
  orders,
  orderStatusHistory,
  productBundleComponents,
  productVariants,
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
import { createDrizzleMarketplaceOffersService } from "../../src/services/marketplace-offers.service";
import { resolveOrderItemCosts } from "../../src/services/orders/cost-resolution";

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
    const detail = await ordersService.getOrderDetail(
      { ...AUTH, scopes: [...AUTH.scopes, "analytics:read"] },
      "ord-1",
    );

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

  it("strips purchase cost and margin when caller lacks analytics:read (warehouse_picker)", async () => {
    const now = new Date("2026-12-08T10:00:00.000Z");
    const orderRow = {
      id: "ord-picker",
      accountId: AUTH.accountId,
      integrationId: INTEGRATION_ID,
      externalOrderId: "EXT-PICKER",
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
      totalGross: "100.00",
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
        orderId: "ord-picker",
        sku: "SKU-SNAP",
        ean: null,
        name: "Item Snapshot",
        imageUrl: null,
        quantity: 1,
        unitPriceGross: "100.00",
        unitPurchasePriceGross: "40.00",
        unitPurchasePriceCurrency: "PLN",
        vatRate: "23.00",
        metadata: {},
        createdAt: now,
      },
    ];

    const makeChain = (table: unknown): unknown => {
      const resolveRows = () => {
        if (table === orders) return [orderRow];
        if (table === orderItems) return itemRows;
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

    const ordersService = createDrizzleOrdersService(mockDb, {
      getFeatureFlags: () => ({ offerMaxStock: true, purchaseCost: true }),
    });
    const detail = await ordersService.getOrderDetail(
      {
        ...AUTH,
        role: "warehouse_picker",
        scopes: ["orders:read"],
      },
      "ord-picker",
    );

    expect(detail.items[0]).toMatchObject({
      unitPurchasePriceGross: null,
      unitPurchasePriceCurrency: null,
      purchasePriceSource: null,
    });
  });

  it("omits purchasePriceGross on marketplace offers for callers without analytics:read", async () => {
    const now = new Date("2026-12-08T10:00:00.000Z");
    const offerJoinRow = {
      offer: {
        id: "off-1",
        accountId: AUTH.accountId,
        integrationId: INTEGRATION_ID,
        externalOfferId: "999",
        name: "Test Offer",
        externalSku: "SKU-1",
        ean: null,
        priceGross: "100.00",
        currency: "PLN",
        availableStock: 5,
        publicationStatus: "ACTIVE",
        imageUrl: null,
        lastFetchedAt: now,
        createdAt: now,
        updatedAt: now,
        rawData: {},
      },
      integrationName: "Allegro",
      integrationProvider: "ALLEGRO",
      integrationConfig: {},
      listing: {
        id: LISTING_ID,
        accountId: AUTH.accountId,
        variantId: VARIANT_ID,
        integrationId: INTEGRATION_ID,
        externalOfferId: "999",
        externalSku: "SKU-1",
        syncStockEnabled: true,
        maxPublishedStock: null,
        requestedVersion: 1,
        lastSyncedStock: 5,
        lastSyncedVersion: 1,
        lastSyncedAt: now,
        lastSyncError: null,
        createdAt: now,
        updatedAt: now,
      },
      variant: {
        id: VARIANT_ID,
        accountId: AUTH.accountId,
        productId: PRODUCT_ID,
        kind: "STANDARD",
        sku: "SKU-1",
        ean: null,
        name: "Default",
        priceGross: "100.00",
        purchasePriceGross: "55.00",
        currency: "PLN",
      },
      productName: "Test Product",
    };

    const makeChain = (): unknown => {
      const chain: Record<string, unknown> = {
        from: () => chain,
        innerJoin: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => Promise.resolve([offerJoinRow]),
        then: (resolve: (v: unknown[]) => unknown) =>
          Promise.resolve([
            { total: 1, linked: 1, syncFailed: 0, syncPending: 0, count: 1 },
          ]).then(resolve),
      };
      return chain;
    };

    const mockDb = {
      select: vi.fn().mockImplementation(() => makeChain()),
    } as unknown as DbClient;

    const offersService = createDrizzleMarketplaceOffersService(mockDb, {
      getFeatureFlags: () => ({ offerMaxStock: true, purchaseCost: true }),
    });

    const pickerList = await offersService.listOffers(
      { ...AUTH, role: "warehouse_picker", scopes: ["products:read"] },
      { limit: 50 },
    );
    expect(
      pickerList.data[0]?.linkedVariant?.purchasePriceGross,
    ).toBeUndefined();

    const adminList = await offersService.listOffers(
      { ...AUTH, scopes: ["products:read", "analytics:read"] },
      { limit: 50 },
    );
    expect(adminList.data[0]?.linkedVariant?.purchasePriceGross).toBe("55.00");
    expect(adminList.data[0]?.linkedVariant?.currency).toBe("PLN");
  });

  it("resolves unique SKU fallback and BUNDLE component rollup (and bundleSnapshot fallback) in resolveOrderItemCosts", async () => {
    const BUNDLE_VARIANT_ID = "550e8400-e29b-41d4-a716-446655440090";
    const SNAP_BUNDLE_ID = "550e8400-e29b-41d4-a716-446655440091";
    const COMP_A = "550e8400-e29b-41d4-a716-446655440092";
    const COMP_B = "550e8400-e29b-41d4-a716-446655440093";

    const makeChain = (table: unknown): unknown => {
      const resolveRows = () => {
        if (table === productVariants) {
          return [
            {
              id: VARIANT_ID,
              sku: "SKU-UNIQUE",
              kind: "STANDARD",
              purchasePriceGross: "18.50",
              currency: "PLN",
            },
            {
              id: COMP_A,
              sku: "COMP-A",
              kind: "STANDARD",
              purchasePriceGross: "10.00",
              currency: "PLN",
            },
            {
              id: COMP_B,
              sku: "COMP-B",
              kind: "STANDARD",
              purchasePriceGross: "15.00",
              currency: "PLN",
            },
          ];
        }
        if (table === productBundleComponents) {
          return [
            {
              bundleVariantId: BUNDLE_VARIANT_ID,
              quantity: 2,
              purchasePriceGross: "12.00",
              currency: "PLN",
            },
          ];
        }
        return [];
      };
      const chain: Record<string, unknown> = {
        from: (t: unknown) => makeChain(t),
        innerJoin: () => chain,
        where: () => chain,
        then: (resolve: (v: unknown[]) => unknown) =>
          Promise.resolve(resolveRows()).then(resolve),
      };
      return chain;
    };

    const mockDb = {
      select: vi.fn().mockImplementation(() => makeChain(null)),
    } as unknown as DbClient;

    const resolved = await resolveOrderItemCosts(mockDb, AUTH.accountId, [
      {
        id: "item-sku",
        sku: "SKU-UNIQUE",
        orderCurrency: "PLN",
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
        bundleSnapshot: null,
      },
      {
        id: "item-bundle-recipe",
        sku: "SET-RECIPE",
        orderCurrency: "PLN",
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
        bundleSnapshot: null,
        reservationVariant: {
          productId: PRODUCT_ID,
          variantId: BUNDLE_VARIANT_ID,
          kind: "BUNDLE",
          purchasePriceGross: null,
          currency: "PLN",
        },
      },
      {
        id: "item-bundle-snap",
        sku: "SET-SNAP",
        orderCurrency: "PLN",
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
        bundleSnapshot: {
          bundleVariantId: SNAP_BUNDLE_ID,
          bundleSku: "SET-SNAP",
          bundleName: "Gift Set",
          components: [
            {
              variantId: COMP_A,
              productId: PRODUCT_ID,
              sku: "COMP-A",
              name: "Comp A",
              quantityPerSet: 2,
              totalQuantity: 2,
            },
            {
              variantId: COMP_B,
              productId: PRODUCT_ID,
              sku: "COMP-B",
              name: "Comp B",
              quantityPerSet: 1,
              totalQuantity: 1,
            },
          ],
        },
      },
    ]);

    expect(resolved.get("item-sku")).toEqual({
      unitPurchasePriceGross: "18.50",
      unitPurchasePriceCurrency: "PLN",
      purchasePriceSource: "VARIANT_FALLBACK",
    });
    expect(resolved.get("item-bundle-recipe")).toEqual({
      unitPurchasePriceGross: "24.00",
      unitPurchasePriceCurrency: "PLN",
      purchasePriceSource: "VARIANT_FALLBACK",
    });
    expect(resolved.get("item-bundle-snap")).toEqual({
      unitPurchasePriceGross: "35.00",
      unitPurchasePriceCurrency: "PLN",
      purchasePriceSource: "VARIANT_FALLBACK",
    });
  });

  it("attaches estimatedMargin in listOrders for analytics:read and omits it without analytics:read", async () => {
    const now = new Date("2026-12-08T10:00:00.000Z");
    const orderRow = {
      id: "ord-list-1",
      accountId: AUTH.accountId,
      integrationId: INTEGRATION_ID,
      externalOrderId: "EXT-LIST-1",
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
      totalGross: "100.00",
      currency: "PLN",
      metadata: {},
      externalCreatedAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const itemRows = [
      {
        id: "item-1",
        orderId: "ord-list-1",
        name: "Widget",
        sku: "SKU-WIDGET",
        quantity: 2,
        unitPriceGross: "50.00",
        unitPurchasePriceGross: "30.00",
        unitPurchasePriceCurrency: "PLN",
        imageUrl: null,
        metadata: {},
      },
    ];

    const makeChain = (table: unknown): unknown => {
      const resolveRows = () => {
        if (table === orders) return [orderRow];
        if (table === orderItems) return itemRows;
        return [];
      };
      const chain: Record<string, unknown> = {
        from: (t: unknown) => makeChain(t),
        innerJoin: () => chain,
        where: () => chain,
        groupBy: () => Promise.resolve([]),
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

    const ordersService = createDrizzleOrdersService(mockDb, {
      getFeatureFlags: () => ({ offerMaxStock: true, purchaseCost: true }),
    });

    const pickerResult = await ordersService.listOrders(
      { ...AUTH, role: "warehouse_picker", scopes: ["orders:read"] },
      { limit: 50 },
    );
    expect(pickerResult.data[0]?.estimatedMargin).toBeUndefined();

    const adminResult = await ordersService.listOrders(
      { ...AUTH, scopes: ["orders:read", "analytics:read"] },
      { limit: 50 },
    );
    expect(adminResult.data[0]?.estimatedMargin).toEqual({
      status: "COMPLETE",
      coveredItemCount: 1,
      totalItemCount: 1,
      coveredRevenue: 100,
      coveredCost: 60,
      estimatedProfit: 40,
      marginPercent: 40,
      isLossOrZero: false,
    });
  });

  it("prefers frozen bundleSnapshot over component reservationVariant and current bundle recipe", async () => {
    const BUNDLE_ID = "550e8400-e29b-41d4-a716-446655440095";
    const COMP_ID = "550e8400-e29b-41d4-a716-446655440096";

    const makeChain = (table: unknown): unknown => {
      const resolveRows = () => {
        if (table === productVariants) {
          return [
            {
              id: COMP_ID,
              purchasePriceGross: null,
              currency: "PLN",
            },
          ];
        }
        if (table === productBundleComponents) {
          return [
            {
              bundleVariantId: BUNDLE_ID,
              quantity: 1,
              purchasePriceGross: "99.00",
              currency: "PLN",
            },
          ];
        }
        return [];
      };
      const chain: Record<string, unknown> = {
        from: (t: unknown) => makeChain(t),
        innerJoin: () => chain,
        where: () => chain,
        then: (resolve: (v: unknown[]) => unknown) =>
          Promise.resolve(resolveRows()).then(resolve),
      };
      return chain;
    };

    const mockDb = {
      select: vi.fn().mockImplementation(() => makeChain(null)),
    } as unknown as DbClient;

    const resolved = await resolveOrderItemCosts(mockDb, AUTH.accountId, [
      {
        id: "item-frozen-bundle",
        sku: "SET-FROZEN",
        orderCurrency: "PLN",
        unitPurchasePriceGross: null,
        unitPurchasePriceCurrency: null,
        bundleSnapshot: {
          bundleVariantId: BUNDLE_ID,
          bundleSku: "SET-FROZEN",
          bundleName: "Frozen Set",
          components: [
            {
              variantId: COMP_ID,
              productId: PRODUCT_ID,
              sku: "COMP-1",
              name: "Comp 1",
              quantityPerSet: 2,
              totalQuantity: 2,
            },
          ],
        },
        reservationVariant: {
          productId: PRODUCT_ID,
          variantId: COMP_ID,
          kind: "STANDARD",
          purchasePriceGross: "15.00",
          currency: "PLN",
        },
      },
    ]);

    expect(resolved.get("item-frozen-bundle")).toEqual({
      unitPurchasePriceGross: null,
      unitPurchasePriceCurrency: null,
      purchasePriceSource: null,
    });
  });
});
