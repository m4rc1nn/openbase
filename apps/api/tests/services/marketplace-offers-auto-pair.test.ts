import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { autoPairMarketplaceOffersInTx } from "../../src/services/marketplace-offers/pairing-domain";
import { createDrizzleMarketplaceOffersService } from "../../src/services/marketplace-offers.service";
import {
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  marketplaceOffers,
  outboxEvents,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbExecutor,
} from "@openbase/database";

interface MockAutoPairState {
  offer: {
    id: string;
    accountId: string;
    integrationId: string;
    externalOfferId: string;
    externalSku: string | null;
    ean: string | null;
    name: string;
    imageUrl: string | null;
    priceGross: string;
    currency: string;
    availableStock: number;
  };
  insertedLevels: Array<Record<string, unknown>>;
  insertedMovements: Array<Record<string, unknown>>;
  insertedLots: Array<Record<string, unknown>>;
  insertedListings: Array<Record<string, unknown>>;
  insertedOutboxEvents: Array<Record<string, unknown>>;
}

function makeMockExecutor(state: MockAutoPairState): DbExecutor {
  const executor = {
    select: () => ({
      from: (table: unknown) => {
        const makeChain = (rows: unknown[]) => ({
          innerJoin: () => makeChain([]),
          where: () => ({
            limit: async () => rows,
            orderBy: () => ({
              limit: async () => rows,
            }),
            then: (resolve: (value: unknown[]) => void) => resolve(rows),
          }),
        });

        if (table === marketplaceOffers) {
          return makeChain([state.offer]);
        }
        return makeChain([]);
      },
    }),
    insert: (table: unknown) => ({
      values: (
        values: Record<string, unknown> | Array<Record<string, unknown>>,
      ) => {
        const rows = Array.isArray(values) ? values : [values];

        if (table === products) {
          return {
            returning: async () => [{ id: "prod-1" }],
          };
        }
        if (table === productVariants) {
          return {
            returning: async () => [{ id: "var-1" }],
          };
        }
        if (table === variantInventoryRevisions) {
          return {
            onConflictDoNothing: async () => [],
          };
        }
        if (table === inventoryLevels) {
          state.insertedLevels.push(...rows);
          return {
            onConflictDoNothing: async () => [],
          };
        }
        if (table === inventoryMovements) {
          state.insertedMovements.push(...rows);
          return {
            returning: async () => [
              { id: "mov-1", createdAt: new Date("2026-12-06T00:00:00Z") },
            ],
          };
        }
        if (table === inventoryLots) {
          state.insertedLots.push(...rows);
          return {
            returning: async () => [{ id: "lot-1" }],
          };
        }
        if (table === productListings) {
          state.insertedListings.push(...rows);
          return Promise.resolve([]);
        }
        if (table === outboxEvents) {
          state.insertedOutboxEvents.push(...rows);
          return {
            onConflictDoNothing: async () => [],
          };
        }

        return Promise.resolve([]);
      },
    }),
  };

  return executor as unknown as DbExecutor;
}

describe("autoPairMarketplaceOffersInTx", () => {
  it("initializes local stock from offer availableStock by default when creating missing products and does not enqueue zero-stock sync", async () => {
    const state: MockAutoPairState = {
      offer: {
        id: "offer-1",
        accountId: "acc-1",
        integrationId: "int-1",
        externalOfferId: "7782653108",
        externalSku: null,
        ean: null,
        name: "Krem czekoladowy",
        imageUrl: null,
        priceGross: "24.99",
        currency: "PLN",
        availableStock: 10,
      },
      insertedLevels: [],
      insertedMovements: [],
      insertedLots: [],
      insertedListings: [],
      insertedOutboxEvents: [],
    };

    const result = await autoPairMarketplaceOffersInTx(
      makeMockExecutor(state),
      {
        accountId: "acc-1",
        input: {
          createMissingProducts: true,
          syncStockEnabled: true,
        },
        actorId: "user-1",
        actorType: "USER",
      },
    );

    expect(result.createdProducts).toBe(1);
    expect(state.insertedLevels).toHaveLength(1);
    expect(state.insertedLevels[0]?.onHand).toBe(10);
    expect(state.insertedMovements).toHaveLength(1);
    expect(state.insertedMovements[0]?.type).toBe("OPENING_BALANCE");
    expect(state.insertedMovements[0]?.deltaOnHand).toBe(10);
    expect(state.insertedLots).toHaveLength(1);
    expect(state.insertedLots[0]?.initialQuantity).toBe(10);
    expect(state.insertedListings[0]?.lastSyncedStock).toBe(10);
    expect(state.insertedListings[0]?.lastSyncedVersion).toBe(1);
    expect(state.insertedOutboxEvents).toHaveLength(0);
  });

  it("keeps onHand at 0 when initializeLocalStock is false without pushing 0 to channel", async () => {
    const state: MockAutoPairState = {
      offer: {
        id: "offer-2",
        accountId: "acc-1",
        integrationId: "int-1",
        externalOfferId: "7782653109",
        externalSku: null,
        ean: null,
        name: "Żelki kwaśne",
        imageUrl: null,
        priceGross: "12.00",
        currency: "PLN",
        availableStock: 15,
      },
      insertedLevels: [],
      insertedMovements: [],
      insertedLots: [],
      insertedListings: [],
      insertedOutboxEvents: [],
    };

    const result = await autoPairMarketplaceOffersInTx(
      makeMockExecutor(state),
      {
        accountId: "acc-1",
        input: {
          createMissingProducts: true,
          initializeLocalStock: false,
          syncStockEnabled: true,
        },
      },
    );

    expect(result.createdProducts).toBe(1);
    expect(state.insertedLevels[0]?.onHand).toBe(0);
    expect(state.insertedMovements).toHaveLength(0);
    expect(state.insertedLots).toHaveLength(0);
    expect(state.insertedListings[0]?.lastSyncedStock).toBeNull();
    expect(state.insertedListings[0]?.lastSyncedVersion).toBe(-1);
    expect(state.insertedOutboxEvents).toHaveLength(0);
  });

  it("filters out ARCHIVED offers in autoPairMarketplaceOffersInTx and listOffers by default", async () => {
    const dialect = new PgDialect();
    const capturedAutoPairSql: string[] = [];
    const autoPairTx = {
      select: () => ({
        from: () => ({
          where: (condition: unknown) => {
            if (condition) {
              capturedAutoPairSql.push(
                dialect.sqlToQuery(condition as never).sql,
              );
            }
            return Promise.resolve([]);
          },
        }),
      }),
    };

    await autoPairMarketplaceOffersInTx(autoPairTx as never, {
      accountId: "acc-1",
      input: { matchBySku: true },
    });
    expect(capturedAutoPairSql[0]).toContain("publication_status");
    expect(capturedAutoPairSql[0]).toContain("<>");

    const capturedListSql: Array<{ sql: string; params: unknown[] }> = [];
    const makeListDb = () => ({
      select: () => ({
        from: () => {
          const chain = {
            leftJoin: () => chain,
            innerJoin: () => chain,
            where: (condition: unknown) => {
              if (condition) {
                capturedListSql.push(dialect.sqlToQuery(condition as never));
              }
              return {
                orderBy: () => ({
                  limit: async () => [],
                }),
                then: (resolve: (value: unknown[]) => void) =>
                  resolve([
                    { total: 0, linked: 0, syncFailed: 0, syncPending: 0 },
                  ]),
              };
            },
          };
          return chain;
        },
      }),
    });

    const service = createDrizzleMarketplaceOffersService(
      makeListDb() as never,
    );
    const auth = {
      accountId: "acc-1",
      subjectId: "user-1",
      subjectType: "USER",
      scopes: [],
    } as never;

    await service.listOffers(auth, {});
    expect(capturedListSql[0]?.sql).toContain("publication_status");
    expect(capturedListSql[0]?.sql).toContain("<>");
    expect(capturedListSql[0]?.params).toContain("ARCHIVED");

    capturedListSql.length = 0;
    await service.listOffers(auth, { publicationStatus: "ENDED" });
    expect(capturedListSql[0]?.sql).toContain("<>");
    expect(capturedListSql[0]?.params).toContain("ARCHIVED");
    expect(capturedListSql[1]?.params).toContain("ENDED");

    capturedListSql.length = 0;
    await service.listOffers(auth, { publicationStatus: "ARCHIVED" });
    expect(capturedListSql[0]?.sql).not.toContain("<>");
    expect(capturedListSql[1]?.params).toContain("ARCHIVED");
  });
});
