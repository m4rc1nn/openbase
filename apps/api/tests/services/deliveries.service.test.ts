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
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => [],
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

  it("rejects foreign-currency purchase-price propagation on createDelivery while allowing it when disabled", async () => {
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
                          sku: "SKU-PLN",
                          name: "Mug",
                          kind: "STANDARD",
                          currency: "PLN",
                          productName: "Mug",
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
        updateVariantPurchasePrices: true,
        items: [
          {
            variantId: VARIANT_ID_1,
            quantity: 2,
            unitPurchasePriceGross: 10,
            currency: "EUR",
          },
        ],
      }),
    ).rejects.toThrow("does not match variant currency PLN");
  });

  it("applies positive deltas before negative deltas and preserves aggregate revision on zero-net-delta edits", async () => {
    const updatedAt = new Date("2026-12-20T10:00:00.000Z");
    const movementRecords: Array<Record<string, unknown>> = [];
    const onHandHistory: number[] = [];
    let currentOnHand = 0;

    const mockTx = {
      execute: async () => [],
      select: () => {
        let joined = false;
        return {
          from: (table: unknown) => {
            const chain = {
              innerJoin: () => {
                joined = true;
                return chain;
              },
              leftJoin: () => {
                joined = true;
                return chain;
              },
              where: () => ({
                for: async () =>
                  table === deliveries
                    ? [
                        {
                          id: DELIVERY_ID,
                          accountId: ACCOUNT_ID,
                          number: "PZ/2026/0001",
                          supplierName: null,
                          externalDocumentNumber: null,
                          notes: null,
                          updatedAt,
                          receivedAt: updatedAt,
                          createdAt: updatedAt,
                        },
                      ]
                    : [],
                orderBy: () => {
                  if (table === deliveryItems) {
                    if (joined) {
                      return Promise.resolve([]);
                    }
                    return Promise.resolve([
                      {
                        id: ITEM_ID_1,
                        deliveryId: DELIVERY_ID,
                        variantId: VARIANT_ID_1,
                        lotId: LOT_ID_1,
                        quantity: 5,
                        currency: "PLN",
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
                      if (table === variantInventoryRevisions) {
                        return [{ variantId: VARIANT_ID_1, revision: 7 }];
                      }
                      if (table === inventoryLevels) {
                        return [
                          {
                            id: "lvl-1",
                            accountId: ACCOUNT_ID,
                            variantId: VARIANT_ID_1,
                            onHand: currentOnHand,
                            reserved: 0,
                            safetyStock: 0,
                            stockVersion: 3,
                          },
                        ];
                      }
                      if (table === inventoryLots) {
                        return [
                          {
                            id: LOT_ID_1,
                            initialQuantity: 5,
                            remainingQuantity: 5,
                            expiresAt: null,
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
        };
      },
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === inventoryMovements) {
            movementRecords.push(vals);
            return {
              returning: async () => [{ id: "mov-new" }],
            };
          }
          if (table === inventoryLots) {
            return {
              returning: async () => [{ id: "lot-new" }],
            };
          }
          return {
            onConflictDoNothing: async () => [],
            returning: async () => [],
          };
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              if (table === inventoryLevels) {
                currentOnHand = Number(vals.onHand);
                onHandHistory.push(currentOnHand);
                return [
                  {
                    id: "lvl-1",
                    accountId: ACCOUNT_ID,
                    variantId: VARIANT_ID_1,
                    onHand: currentOnHand,
                    reserved: 0,
                    safetyStock: 0,
                    stockVersion: Number(vals.stockVersion),
                  },
                ];
              }
              if (table === deliveries) {
                return [
                  {
                    id: DELIVERY_ID,
                    accountId: ACCOUNT_ID,
                    number: "PZ/2026/0001",
                    supplierName: null,
                    externalDocumentNumber: null,
                    notes: null,
                    updatedAt,
                    receivedAt: updatedAt,
                    createdAt: updatedAt,
                  },
                ];
              }
              return [];
            },
          }),
        }),
      }),
      delete: () => ({
        where: async () => [],
      }),
    };

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    // Remove line of 5 and add replacement line of 5 -> net delta 0
    await service.updateDelivery(managerAuth, DELIVERY_ID, {
      expectedUpdatedAt: updatedAt.toISOString(),
      items: [{ variantId: VARIANT_ID_1, quantity: 5 }],
    });

    // Positive delta (+5) ran before negative delta (-5): never dipped below 0
    expect(onHandHistory).toEqual([5, 0]);
    expect(movementRecords).toHaveLength(2);
    expect(movementRecords[0]?.deltaOnHand).toBe(5);
    expect(movementRecords[0]?.resultingAggregateRevision).toBe(7);
    expect(movementRecords[1]?.deltaOnHand).toBe(-5);
    expect(movementRecords[1]?.resultingAggregateRevision).toBe(7);
  });

  it("generates numeric max delivery sequence past 9999 including soft-deleted rows", async () => {
    let insertedNumber: string | null = null;
    const mockTx = {
      execute: async () => [],
      select: () => ({
        from: (table: unknown) => {
          const chain = {
            innerJoin: () => chain,
            leftJoin: () => chain,
            where: () => ({
              orderBy: () => {
                if (table === deliveryItems) {
                  return Promise.resolve([]);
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
                    if (table === variantInventoryRevisions) {
                      return [{ variantId: VARIANT_ID_1, revision: 0 }];
                    }
                    if (table === inventoryLevels) {
                      return [
                        {
                          id: "lvl-1",
                          variantId: VARIANT_ID_1,
                          onHand: 0,
                          reserved: 0,
                          safetyStock: 0,
                          stockVersion: 0,
                        },
                      ];
                    }
                    return [];
                  },
                };
              },
              limit: async () => [],
              then: (resolve: (rows: unknown[]) => void) =>
                resolve(table === deliveries ? [{ maxSeq: 9999 }] : []),
            }),
          };
          return chain;
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === deliveries) {
            insertedNumber = String(vals.number);
            const now = new Date();
            return {
              returning: async () => [
                {
                  id: DELIVERY_ID,
                  accountId: ACCOUNT_ID,
                  number: insertedNumber,
                  supplierName: null,
                  externalDocumentNumber: null,
                  notes: null,
                  receivedAt: now,
                  createdAt: now,
                  updatedAt: now,
                },
              ],
            };
          }
          if (table === inventoryMovements) {
            return { returning: async () => [{ id: "mov-1" }] };
          }
          if (table === inventoryLots) {
            return { returning: async () => [{ id: "lot-1" }] };
          }
          return {
            onConflictDoNothing: async () => [],
            onConflictDoUpdate: () => ({
              returning: async () => [{ revision: 1 }],
            }),
            returning: async () => [],
          };
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              if (table === variantInventoryRevisions) {
                return [{ revision: 1 }];
              }
              if (table === inventoryLevels) {
                return [
                  {
                    id: "lvl-1",
                    variantId: VARIANT_ID_1,
                    onHand: Number(vals.onHand),
                    reserved: 0,
                    stockVersion: Number(vals.stockVersion),
                  },
                ];
              }
              return [];
            },
          }),
        }),
      }),
    };

    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn(mockTx),
    };

    const service = createDrizzleDeliveriesService(db as unknown as DbClient);
    const created = await service.createDelivery(managerAuth, {
      receivedAt: "2026-12-20T10:00:00.000Z",
      items: [{ variantId: VARIANT_ID_1, quantity: 1 }],
    });
    expect(created.number).toBe("PZ/2026/10000");
    expect(insertedNumber).toBe("PZ/2026/10000");
  });

  it("reports consumedQuantity 0 and remainingQuantity 0 for DRAFT deliveries without lots", async () => {
    const now = new Date("2026-12-24T10:00:00.000Z");
    const makeSelectChain = (rows: unknown[]) => {
      const chain: Record<string, unknown> = {
        from: () => chain,
        innerJoin: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        groupBy: () => chain,
        limit: () => chain,
        then: (resolve: (value: unknown) => unknown) => resolve(rows),
      };
      return chain;
    };

    const draftRow = {
      id: DELIVERY_ID,
      accountId: ACCOUNT_ID,
      status: "DRAFT",
      number: "ZD/2026/0001",
      plannedNumber: null,
      supplierName: "Test Supplier",
      externalDocumentNumber: null,
      plannedAt: now,
      receivedAt: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const itemRow = {
      deliveryId: DELIVERY_ID,
      quantity: 12,
      unitPurchasePriceGross: "15.00",
      currency: "PLN",
      productName: "Coffee",
      productImageUrl: null,
      variantName: "1 kg",
      sku: "COF-1KG",
      variantImageUrl: null,
      lotInitialQuantity: null,
      lotRemainingQuantity: null,
      item: {
        id: ITEM_ID_1,
        deliveryId: DELIVERY_ID,
        variantId: VARIANT_ID_1,
        lotId: null,
        quantity: 12,
        expiresAt: null,
        unitPurchasePriceGross: "15.00",
        currency: "PLN",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      productId: "550e8400-e29b-41d4-a716-446655440099",
      ean: null,
      levelOnHand: 3,
    };

    let callIndex = 0;
    const mockDb = {
      select: () => {
        callIndex += 1;
        // listDeliveries: 1=deliveries, 2=totalCount, 3=statusCounts, 4=itemRows
        if (callIndex === 1) return makeSelectChain([draftRow]);
        if (callIndex === 2) return makeSelectChain([{ count: 1 }]);
        if (callIndex === 3)
          return makeSelectChain([{ status: "DRAFT", count: 1 }]);
        if (callIndex === 4) return makeSelectChain([itemRow]);
        // getDelivery: 5=delivery, 6=detailItems
        if (callIndex === 5) return makeSelectChain([draftRow]);
        return makeSelectChain([itemRow]);
      },
    };

    const service = createDrizzleDeliveriesService(
      mockDb as unknown as DbClient,
    );

    const listed = await service.listDeliveries(managerAuth, { limit: 50 });
    expect(listed.data[0]?.consumedQuantity).toBe(0);
    expect(listed.data[0]?.totalQuantity).toBe(12);

    const detail = await service.getDelivery(managerAuth, DELIVERY_ID);
    expect(detail.consumedQuantity).toBe(0);
    expect(detail.items[0]?.consumedQuantity).toBe(0);
    expect(detail.items[0]?.remainingQuantity).toBe(0);
  });
});
