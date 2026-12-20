import { describe, expect, it } from "vitest";
import {
  deliveries,
  deliveryItems,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
} from "@openbase/database";
import {
  computeDeliveryPurchaseTotal,
  createDrizzleDeliveriesService,
} from "../../src/services/deliveries/deliveries.service";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../../src/lib/errors/domain-errors";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const VARIANT_ID_1 = "550e8400-e29b-41d4-a716-446655440011";
const VARIANT_ID_2 = "550e8400-e29b-41d4-a716-446655440012";
const DELIVERY_ID = "550e8400-e29b-41d4-a716-446655440021";
const ITEM_ID_1 = "550e8400-e29b-41d4-a716-446655440031";
const LOT_ID_1 = "550e8400-e29b-41d4-a716-446655440041";

const managerAuth = {
  actorId: "user-manager",
  accountId: ACCOUNT_ID,
  actorType: "user" as const,
  role: "manager" as const,
  scopes: ["inventory:read", "inventory:write"] as const,
};

describe("computeDeliveryPurchaseTotal", () => {
  it("sums priced items in integer cents when currencies match", () => {
    expect(
      computeDeliveryPurchaseTotal([
        { quantity: 3, unitPurchasePriceGross: "10.10", currency: "PLN" },
        { quantity: 2, unitPurchasePriceGross: "5.25", currency: "pln" },
        { quantity: 4, unitPurchasePriceGross: null, currency: "PLN" },
      ]),
    ).toEqual({ totalPurchaseGross: "40.80", currency: "PLN" });
  });

  it("returns null total on mixed currencies or no priced lines", () => {
    expect(
      computeDeliveryPurchaseTotal([
        { quantity: 1, unitPurchasePriceGross: "10.00", currency: "PLN" },
        { quantity: 1, unitPurchasePriceGross: "5.00", currency: "EUR" },
      ]),
    ).toEqual({ totalPurchaseGross: null, currency: null });

    expect(
      computeDeliveryPurchaseTotal([
        { quantity: 2, unitPurchasePriceGross: null, currency: "PLN" },
      ]),
    ).toEqual({ totalPurchaseGross: null, currency: null });
  });
});

describe("deliveries service rules", () => {
  it("rejects BUNDLE variants on createDelivery", async () => {
    const mockTx = {
      execute: async () => [],
      select: () => ({
        from: (table: unknown) => {
          const chain = {
            innerJoin: () => chain,
            where: () => ({
              orderBy: () => ({
                for: async () =>
                  table === productVariants
                    ? [
                        {
                          id: VARIANT_ID_1,
                          sku: "SET-001",
                          name: "Gift Set",
                          kind: "BUNDLE",
                          currency: "PLN",
                          productName: "Gift Set",
                        },
                      ]
                    : [],
              }),
              limit: async () => [],
            }),
          };
          return chain;
        },
      }),
    };

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    await expect(
      service.createDelivery(managerAuth, {
        items: [{ variantId: VARIANT_ID_1, quantity: 5 }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("rejects updateDelivery on stale expectedUpdatedAt with 409 ConflictError", async () => {
    const mockTx = {
      select: () => ({
        from: () => ({
          where: () => ({
            for: async () => [
              {
                id: DELIVERY_ID,
                accountId: ACCOUNT_ID,
                number: "PZ/2026/0001",
                updatedAt: new Date("2026-12-20T10:05:00.000Z"),
                receivedAt: new Date("2026-12-20T10:00:00.000Z"),
              },
            ],
          }),
        }),
      }),
    };

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    await expect(
      service.updateDelivery(managerAuth, DELIVERY_ID, {
        expectedUpdatedAt: "2026-12-20T10:00:00.000Z",
        items: [{ id: ITEM_ID_1, variantId: VARIANT_ID_1, quantity: 5 }],
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejects decreasing line quantity below already consumed lot quantity", async () => {
    const updatedAt = new Date("2026-12-20T10:00:00.000Z");
    const mockTx = {
      select: () => ({
        from: (table: unknown) => {
          const chain = {
            innerJoin: () => chain,
            where: () => ({
              for: async () => {
                if (table === deliveries) {
                  return [
                    {
                      id: DELIVERY_ID,
                      accountId: ACCOUNT_ID,
                      number: "PZ/2026/0001",
                      updatedAt,
                      receivedAt: updatedAt,
                    },
                  ];
                }
                return [];
              },
              orderBy: () => {
                if (table === deliveryItems) {
                  return Promise.resolve([
                    {
                      id: ITEM_ID_1,
                      deliveryId: DELIVERY_ID,
                      variantId: VARIANT_ID_1,
                      lotId: LOT_ID_1,
                      quantity: 10,
                    },
                  ]);
                }
                return {
                  for: async () => {
                    if (table === productVariants) {
                      return [
                        {
                          id: VARIANT_ID_1,
                          sku: "SKU-1",
                          name: "Mug",
                          kind: "STANDARD",
                          currency: "PLN",
                          productName: "Mug",
                        },
                      ];
                    }
                    if (table === inventoryLevels) {
                      return [
                        {
                          id: "lvl-1",
                          accountId: ACCOUNT_ID,
                          variantId: VARIANT_ID_1,
                          onHand: 4,
                          reserved: 0,
                          safetyStock: 0,
                          stockVersion: 2,
                        },
                      ];
                    }
                    if (table === inventoryLots) {
                      return [
                        {
                          id: LOT_ID_1,
                          initialQuantity: 10,
                          remainingQuantity: 4,
                        },
                      ];
                    }
                    return [];
                  },
                };
              },
            }),
          };
          return chain;
        },
      }),
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => [],
        }),
      }),
    };

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    await expect(
      service.updateDelivery(managerAuth, DELIVERY_ID, {
        expectedUpdatedAt: updatedAt.toISOString(),
        items: [{ id: ITEM_ID_1, variantId: VARIANT_ID_1, quantity: 5 }],
      }),
    ).rejects.toThrow("already sold or used");
  });

  it("rejects removing a delivery line when units were already consumed", async () => {
    const updatedAt = new Date("2026-12-20T10:00:00.000Z");
    const mockTx = {
      select: () => ({
        from: (table: unknown) => {
          const chain = {
            innerJoin: () => chain,
            where: () => ({
              for: async () =>
                table === deliveries
                  ? [
                      {
                        id: DELIVERY_ID,
                        accountId: ACCOUNT_ID,
                        number: "PZ/2026/0001",
                        updatedAt,
                        receivedAt: updatedAt,
                      },
                    ]
                  : [],
              orderBy: () => {
                if (table === deliveryItems) {
                  return Promise.resolve([
                    {
                      id: ITEM_ID_1,
                      deliveryId: DELIVERY_ID,
                      variantId: VARIANT_ID_1,
                      lotId: LOT_ID_1,
                      quantity: 10,
                    },
                  ]);
                }
                return {
                  for: async () => {
                    if (table === productVariants) {
                      return [
                        {
                          id: VARIANT_ID_1,
                          sku: "SKU-1",
                          name: "Mug",
                          kind: "STANDARD",
                          currency: "PLN",
                          productName: "Mug",
                        },
                        {
                          id: VARIANT_ID_2,
                          sku: "SKU-2",
                          name: "Spoon",
                          kind: "STANDARD",
                          currency: "PLN",
                          productName: "Spoon",
                        },
                      ];
                    }
                    if (table === inventoryLevels) {
                      return [
                        {
                          id: "lvl-1",
                          variantId: VARIANT_ID_1,
                          onHand: 10,
                          reserved: 0,
                          stockVersion: 1,
                        },
                        {
                          id: "lvl-2",
                          variantId: VARIANT_ID_2,
                          onHand: 0,
                          reserved: 0,
                          stockVersion: 0,
                        },
                      ];
                    }
                    if (table === inventoryLots) {
                      return [
                        {
                          id: LOT_ID_1,
                          initialQuantity: 10,
                          remainingQuantity: 8,
                        },
                      ];
                    }
                    return [];
                  },
                };
              },
            }),
          };
          return chain;
        },
      }),
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => [],
        }),
      }),
    };

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    await expect(
      service.updateDelivery(managerAuth, DELIVERY_ID, {
        expectedUpdatedAt: updatedAt.toISOString(),
        items: [{ variantId: VARIANT_ID_2, quantity: 3 }],
      }),
    ).rejects.toThrow("Cannot remove");
  });

  it("rejects deleting a delivery when any unit from its lots was consumed", async () => {
    const updatedAt = new Date("2026-12-20T10:00:00.000Z");
    const mockTx = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            for: async () =>
              table === deliveries
                ? [
                    {
                      id: DELIVERY_ID,
                      accountId: ACCOUNT_ID,
                      number: "PZ/2026/0009",
                      updatedAt,
                      receivedAt: updatedAt,
                    },
                  ]
                : [],
            orderBy: () => {
              if (table === deliveryItems) {
                return Promise.resolve([
                  {
                    id: ITEM_ID_1,
                    variantId: VARIANT_ID_1,
                    lotId: LOT_ID_1,
                    quantity: 10,
                  },
                ]);
              }
              return {
                for: async () =>
                  table === inventoryLots
                    ? [
                        {
                          id: LOT_ID_1,
                          initialQuantity: 10,
                          remainingQuantity: 9,
                        },
                      ]
                    : [],
              };
            },
          }),
        }),
      }),
    };

    // Keep unused imported tables referenced cleanly
    void inventoryMovements;
    void variantInventoryRevisions;

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    await expect(
      service.deleteDelivery(managerAuth, DELIVERY_ID),
    ).rejects.toThrow("already sold or used");
  });
});
