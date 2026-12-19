import { describe, it, expect, vi } from "vitest";
import {
  pushInventoryStock,
  syncListingStock,
} from "../../src/activities/inventory";
import type { ActivityContext } from "../../src/activities/context";
import { CredentialVault } from "@openbase/integrations-core";
import { marketplaceOffers, productListings } from "@openbase/database";

describe("inventory activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("skips stale inventory updates according to monotonic version guard", async () => {
    const mockDbUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "integration-1",
              status: "ACTIVE",
              provider: "ALLEGRO",
              encryptedCredentials: vault.encrypt({ token: "tok" }),
              config: {
                inventoryVersions: {
                  "SKU-ALREADY-V5": 5,
                },
              },
            },
          ]),
        }),
      }),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockSyncInventory = vi.fn().mockResolvedValue(undefined);
    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        syncInventory: mockSyncInventory,
      }),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      registry: mockRegistry,
    };

    const result = await pushInventoryStock(context, {
      integrationId: "integration-1",
      items: [
        { sku: "SKU-ALREADY-V5", stock: 10, version: 4 },
        { sku: "SKU-ALREADY-V5", stock: 12, version: 5 },
        { sku: "SKU-NEW", stock: 20, version: 1 },
      ],
    });

    expect(result.skippedCount).toBe(2);
    expect(result.pushedCount).toBe(1);
    expect(mockSyncInventory).toHaveBeenCalledWith(expect.anything(), [
      { sku: "SKU-NEW", stock: 20 },
    ]);
    expect(mockDbUpdate).toHaveBeenCalled();
  });

  it("updates marketplaceOffers.availableStock when syncListingStock succeeds", async () => {
    const updateCalls: Array<{ table: unknown; values: unknown }> = [];
    const mockDbUpdate = vi.fn().mockImplementation((table: unknown) => ({
      set: vi.fn().mockImplementation((values: unknown) => {
        updateCalls.push({ table, values });
        return {
          where: vi.fn().mockResolvedValue([]),
        };
      }),
    }));

    const selectQueue: Array<unknown[]> = [
      [
        {
          id: "integration-1",
          accountId: "acc-1",
          status: "ACTIVE",
          provider: "ALLEGRO",
          encryptedCredentials: vault.encrypt({ token: "tok" }),
          config: {},
        },
      ],
      [
        {
          id: "listing-1",
          accountId: "acc-1",
          variantId: "var-1",
          integrationId: "integration-1",
          externalOfferId: "7782606481",
          syncStockEnabled: true,
          maxPublishedStock: null,
          requestedVersion: 2,
          lastSyncedVersion: 1,
        },
      ],
      [{ revision: 2 }],
      [{ sku: "SKU-1" }],
      [{ onHand: 12, reserved: 2, safetyStock: 0 }],
    ];

    const mockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => ({
            limit: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectQueue.shift() ?? []),
              ),
            then: (onFulfilled: (val: unknown[]) => unknown) =>
              Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
          })),
        }),
      })),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockSyncInventory = vi.fn().mockResolvedValue(undefined);
    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        syncInventory: mockSyncInventory,
      }),
    } as unknown as ActivityContext["registry"];

    const result = await syncListingStock(
      { db: mockDb, vault, registry: mockRegistry },
      { integrationId: "integration-1", listingId: "listing-1" },
    );

    expect(result.pushed).toBe(true);
    expect(result.pushedStock).toBe(10);
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0]?.table).toBe(productListings);
    expect(updateCalls[0]?.values).toMatchObject({ lastSyncedStock: 10 });
    expect(updateCalls[1]?.table).toBe(marketplaceOffers);
    expect(updateCalls[1]?.values).toMatchObject({ availableStock: 10 });
  });

  it("caps pushed stock to maxPublishedStock when real sellable stock is higher (even when FEATURE_OFFER_MAX_STOCK is false)", async () => {
    const prevFlag = process.env.FEATURE_OFFER_MAX_STOCK;
    process.env.FEATURE_OFFER_MAX_STOCK = "false";

    try {
      const updateCalls: Array<{
        table: unknown;
        values: Record<string, unknown>;
      }> = [];
      const mockDbUpdate = vi.fn().mockImplementation((table: unknown) => ({
        set: vi.fn().mockImplementation((values: Record<string, unknown>) => {
          updateCalls.push({ table, values });
          return {
            where: vi.fn().mockResolvedValue(undefined),
          };
        }),
      }));

      const selectQueue: Array<unknown[]> = [
        [
          {
            id: "integration-1",
            accountId: "acc-1",
            status: "ACTIVE",
            provider: "ALLEGRO",
            encryptedCredentials: vault.encrypt({ token: "tok" }),
            config: {},
          },
        ],
        [
          {
            id: "listing-1",
            accountId: "acc-1",
            variantId: "var-1",
            integrationId: "integration-1",
            externalOfferId: "7782606481",
            syncStockEnabled: true,
            maxPublishedStock: 5,
            requestedVersion: 3,
            lastSyncedVersion: 1,
          },
        ],
        [{ revision: 3 }],
        [{ sku: "SKU-1" }],
        [{ onHand: 100, reserved: 0, safetyStock: 0 }],
      ];

      const mockDb = {
        select: vi.fn().mockImplementation(() => ({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() => ({
              limit: vi
                .fn()
                .mockImplementation(() =>
                  Promise.resolve(selectQueue.shift() ?? []),
                ),
              then: (onFulfilled: (val: unknown[]) => unknown) =>
                Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
            })),
          }),
        })),
        update: mockDbUpdate,
      } as unknown as ActivityContext["db"];

      const mockSyncInventory = vi.fn().mockResolvedValue(undefined);
      const mockRegistry = {
        getMarketplace: vi.fn().mockReturnValue({
          syncInventory: mockSyncInventory,
        }),
      } as unknown as ActivityContext["registry"];

      const result = await syncListingStock(
        { db: mockDb, vault, registry: mockRegistry },
        { integrationId: "integration-1", listingId: "listing-1" },
      );

      expect(result.pushed).toBe(true);
      expect(result.pushedStock).toBe(5);
      expect(mockSyncInventory).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ stock: 5 }),
      ]);
      expect(updateCalls[0]?.values).toMatchObject({ lastSyncedStock: 5 });
      expect(updateCalls[1]?.values).toMatchObject({ availableStock: 5 });
    } finally {
      if (prevFlag === undefined) {
        delete process.env.FEATURE_OFFER_MAX_STOCK;
      } else {
        process.env.FEATURE_OFFER_MAX_STOCK = prevFlag;
      }
    }
  });

  it("pushes real lower stock when sellable stock is below maxPublishedStock", async () => {
    const updateCalls: Array<{
      table: unknown;
      values: Record<string, unknown>;
    }> = [];
    const mockDbUpdate = vi.fn().mockImplementation((table: unknown) => ({
      set: vi.fn().mockImplementation((values: Record<string, unknown>) => {
        updateCalls.push({ table, values });
        return {
          where: vi.fn().mockResolvedValue(undefined),
        };
      }),
    }));

    const selectQueue: Array<unknown[]> = [
      [
        {
          id: "integration-1",
          accountId: "acc-1",
          status: "ACTIVE",
          provider: "ALLEGRO",
          encryptedCredentials: vault.encrypt({ token: "tok" }),
          config: {},
        },
      ],
      [
        {
          id: "listing-1",
          accountId: "acc-1",
          variantId: "var-1",
          integrationId: "integration-1",
          externalOfferId: "7782606481",
          syncStockEnabled: true,
          maxPublishedStock: 5,
          requestedVersion: 3,
          lastSyncedVersion: 1,
        },
      ],
      [{ revision: 3 }],
      [{ sku: "SKU-1" }],
      [{ onHand: 3, reserved: 0, safetyStock: 0 }],
    ];

    const mockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => ({
            limit: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectQueue.shift() ?? []),
              ),
            then: (onFulfilled: (val: unknown[]) => unknown) =>
              Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
          })),
        }),
      })),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockSyncInventory = vi.fn().mockResolvedValue(undefined);
    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        syncInventory: mockSyncInventory,
      }),
    } as unknown as ActivityContext["registry"];

    const result = await syncListingStock(
      { db: mockDb, vault, registry: mockRegistry },
      { integrationId: "integration-1", listingId: "listing-1" },
    );

    expect(result.pushedStock).toBe(3);
    expect(updateCalls[0]?.values).toMatchObject({ lastSyncedStock: 3 });
    expect(updateCalls[1]?.values).toMatchObject({ availableStock: 3 });
  });

  it("does not update lastSyncedStock or availableStock when adapter sync fails", async () => {
    const updateCalls: Array<{
      table: unknown;
      values: Record<string, unknown>;
    }> = [];
    const mockDbUpdate = vi.fn().mockImplementation((table: unknown) => ({
      set: vi.fn().mockImplementation((values: Record<string, unknown>) => {
        updateCalls.push({ table, values });
        return {
          where: vi.fn().mockResolvedValue(undefined),
        };
      }),
    }));

    const selectQueue: Array<unknown[]> = [
      [
        {
          id: "integration-1",
          accountId: "acc-1",
          status: "ACTIVE",
          provider: "ALLEGRO",
          encryptedCredentials: vault.encrypt({ token: "tok" }),
          config: {},
        },
      ],
      [
        {
          id: "listing-1",
          accountId: "acc-1",
          variantId: "var-1",
          integrationId: "integration-1",
          externalOfferId: "7782606481",
          syncStockEnabled: true,
          maxPublishedStock: 5,
          requestedVersion: 3,
          lastSyncedVersion: 1,
        },
      ],
      [{ revision: 3 }],
      [{ sku: "SKU-1" }],
      [{ onHand: 100, reserved: 0, safetyStock: 0 }],
    ];

    const mockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => ({
            limit: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectQueue.shift() ?? []),
              ),
            then: (onFulfilled: (val: unknown[]) => unknown) =>
              Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
          })),
        }),
      })),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockSyncInventory = vi
      .fn()
      .mockRejectedValue(new Error("Allegro API 503"));
    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        syncInventory: mockSyncInventory,
      }),
    } as unknown as ActivityContext["registry"];

    await expect(
      syncListingStock(
        { db: mockDb, vault, registry: mockRegistry },
        { integrationId: "integration-1", listingId: "listing-1" },
      ),
    ).rejects.toThrow("Allegro API 503");

    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]?.table).toBe(productListings);
    expect(updateCalls[0]?.values).toMatchObject({
      lastSyncError: "Allegro API 503",
    });
    expect(updateCalls[0]?.values).not.toHaveProperty("lastSyncedStock");
  });

  it("computes bottleneck stock and applies maxPublishedStock cap for BUNDLE variants", async () => {
    const mockDbUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const selectQueue: Array<unknown[]> = [
      [
        {
          id: "integration-1",
          accountId: "acc-1",
          status: "ACTIVE",
          provider: "ALLEGRO",
          encryptedCredentials: vault.encrypt({ token: "tok" }),
          config: {},
        },
      ],
      [
        {
          id: "listing-bundle",
          accountId: "acc-1",
          variantId: "bundle-1",
          integrationId: "integration-1",
          externalOfferId: "999000111",
          syncStockEnabled: true,
          maxPublishedStock: 2,
          requestedVersion: 4,
          lastSyncedVersion: 3,
        },
      ],
      [{ revision: 4 }],
      [{ sku: "SET-MUG-2SPOON", kind: "BUNDLE" }],
      [
        {
          bundleVariantId: "bundle-1",
          componentVariantId: "comp-mug",
          productId: "p1",
          productName: "Mug",
          variantName: "White",
          sku: "MUG",
          ean: null,
          imageUrl: null,
          productImageUrl: null,
          quantity: 1,
          sortOrder: 0,
          weightGrams: 250,
          purchasePriceGross: "10.00",
          currency: "PLN",
        },
        {
          bundleVariantId: "bundle-1",
          componentVariantId: "comp-spoon",
          productId: "p2",
          productName: "Spoon",
          variantName: "Gold",
          sku: "SPOON",
          ean: null,
          imageUrl: null,
          productImageUrl: null,
          quantity: 2,
          sortOrder: 1,
          weightGrams: 40,
          purchasePriceGross: "3.00",
          currency: "PLN",
        },
      ],
      [
        { variantId: "comp-mug", onHand: 10, reserved: 0, safetyStock: 0 },
        { variantId: "comp-spoon", onHand: 7, reserved: 0, safetyStock: 0 },
      ],
    ];

    const mockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation(() => ({
          innerJoin: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi
                  .fn()
                  .mockImplementation(() =>
                    Promise.resolve(selectQueue.shift() ?? []),
                  ),
              }),
            }),
          }),
          where: vi.fn().mockImplementation(() => ({
            limit: vi
              .fn()
              .mockImplementation(() =>
                Promise.resolve(selectQueue.shift() ?? []),
              ),
            then: (onFulfilled: (val: unknown[]) => unknown) =>
              Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
          })),
        })),
      })),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockSyncInventory = vi.fn().mockResolvedValue(undefined);
    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        syncInventory: mockSyncInventory,
      }),
    } as unknown as ActivityContext["registry"];

    const result = await syncListingStock(
      { db: mockDb, vault, registry: mockRegistry },
      { integrationId: "integration-1", listingId: "listing-bundle" },
    );

    expect(result.pushed).toBe(true);
    expect(result.pushedStock).toBe(2);
    expect(mockSyncInventory).toHaveBeenCalledWith(expect.anything(), [
      { sku: "SET-MUG-2SPOON", externalOfferId: "999000111", stock: 2 },
    ]);
  });
});
