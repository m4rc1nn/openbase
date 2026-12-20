import { describe, expect, it } from "vitest";
import {
  bulkPairMarketplaceOffers,
  pairMarketplaceOfferInTx,
} from "../../src/services/marketplace-offers/pairing-domain";
import {
  integrations,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  inventoryReservations,
  marketplaceOffers,
  productListings,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
} from "@openbase/database";

interface MockDbState {
  existingListings: Array<{
    id: string;
    accountId: string;
    integrationId: string;
    externalOfferId: string;
    variantId: string;
  }>;
  existingLevel: {
    id: string;
    onHand: number;
    reserved: number;
    stockVersion: number;
  } | null;
  priorMovements: Array<{ id: string; idempotencyKey: string | null }>;
  priorReservation: boolean;
  simulateRaceForExternalOfferId?: string;
  insertedListings: Array<Record<string, unknown>>;
  insertedMovements: Array<Record<string, unknown>>;
  insertedLots: Array<Record<string, unknown>>;
  upsertedLevels: Array<{
    target: unknown;
    values: Record<string, unknown>;
  }>;
}

function makeMockDb(state: MockDbState): DbClient {
  const createExecutor = () => ({
    select: () => ({
      from: (table: unknown) => {
        const makeChain = (rows: unknown[]) => {
          const chain = {
            innerJoin: () => makeChain([]),
            where: () => ({
              limit: async () => rows,
              orderBy: () => ({
                limit: async () => rows,
              }),
              then: (resolve: (value: unknown[]) => void) => resolve(rows),
            }),
          };
          return chain;
        };

        if (table === productVariants) {
          return makeChain([{ id: "var-1" }]);
        }
        if (table === marketplaceOffers) {
          return makeChain([
            {
              id: "off-1",
              integrationId: "int-1",
              externalOfferId: "EXT-1",
              externalSku: "SKU-1",
              availableStock: 25,
              publicationStatus: "ACTIVE",
            },
            {
              id: "off-2",
              integrationId: "int-1",
              externalOfferId: "EXT-2",
              externalSku: "SKU-2",
              availableStock: 30,
              publicationStatus: "ACTIVE",
            },
            {
              id: "off-3",
              integrationId: "int-1",
              externalOfferId: "EXT-3",
              externalSku: "SKU-3",
              availableStock: 15,
              publicationStatus: "ACTIVE",
            },
          ]);
        }
        if (table === integrations) {
          return makeChain([
            { id: "int-1", status: "ACTIVE", type: "MARKETPLACE" },
          ]);
        }
        if (table === variantInventoryRevisions) {
          return makeChain([{ revision: 0 }]);
        }
        if (table === productListings) {
          // Sequential calls check off-1, off-2, off-3 in order
          const callIndex =
            (state as MockDbState & { listingCheckIdx?: number })
              .listingCheckIdx ?? 0;
          (
            state as MockDbState & { listingCheckIdx?: number }
          ).listingCheckIdx = callIndex + 1;
          const externalIds = ["EXT-1", "EXT-2", "EXT-3", "EXT-2"];
          const targetExt = externalIds[callIndex] ?? "EXT-1";
          const found = state.existingListings.filter(
            (l) => l.externalOfferId === targetExt,
          );
          return makeChain(found);
        }
        if (table === inventoryMovements) {
          const idx =
            (state as MockDbState & { movCheckIdx?: number }).movCheckIdx ?? 0;
          (state as MockDbState & { movCheckIdx?: number }).movCheckIdx =
            idx + 1;
          // 1st call is idempotency check, 2nd is priorMovement check
          if (idx === 0) {
            return makeChain(
              state.priorMovements.filter((m) => m.idempotencyKey === "idem-1"),
            );
          }
          return makeChain(state.priorMovements);
        }
        if (table === inventoryLevels) {
          return makeChain(state.existingLevel ? [state.existingLevel] : []);
        }
        if (table === inventoryReservations) {
          return makeChain(state.priorReservation ? [{ id: "res-1" }] : []);
        }
        return makeChain([]);
      },
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        if (table === productListings) {
          return {
            returning: async () => {
              if (
                state.simulateRaceForExternalOfferId &&
                values.externalOfferId === state.simulateRaceForExternalOfferId
              ) {
                const err = new Error("duplicate key") as Error & {
                  code: string;
                };
                err.code = "23505";
                throw err;
              }
              state.insertedListings.push(values);
              return [{ id: `listing-${state.insertedListings.length}` }];
            },
          };
        }
        if (table === variantInventoryRevisions) {
          return {
            onConflictDoUpdate: () => ({
              returning: async () => [{ revision: 1 }],
            }),
          };
        }
        if (table === inventoryLevels) {
          return {
            onConflictDoUpdate: async (opts: { target: unknown }) => {
              state.upsertedLevels.push({ target: opts.target, values });
            },
          };
        }
        if (table === inventoryMovements) {
          state.insertedMovements.push(values);
          const created = {
            id: `mov-${state.insertedMovements.length}`,
            createdAt: new Date("2026-12-03T10:00:00.000Z"),
          };
          return {
            returning: async () => [created],
          };
        }
        if (table === inventoryLots) {
          state.insertedLots.push(values);
          return {
            returning: async () => [
              { id: `lot-${state.insertedLots.length}`, ...values },
            ],
          };
        }
        return Promise.resolve([]);
      },
    }),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
      fn(createExecutor()),
  });

  return createExecutor() as unknown as DbClient;
}

describe("bulkPairMarketplaceOffers domain", () => {
  it("reports partial results, avoids reassigning conflicts, and initializes stock at most once using warehouse+variant conflict target", async () => {
    const state: MockDbState = {
      existingListings: [
        {
          id: "list-already",
          accountId: "acc-1",
          integrationId: "int-1",
          externalOfferId: "EXT-1",
          variantId: "var-1",
        },
        {
          id: "list-other",
          accountId: "acc-1",
          integrationId: "int-1",
          externalOfferId: "EXT-2",
          variantId: "var-other",
        },
      ],
      existingLevel: null,
      priorMovements: [],
      priorReservation: false,
      insertedListings: [],
      insertedMovements: [],
      insertedLots: [],
      upsertedLevels: [],
    };

    const db = makeMockDb(state);
    const result = await bulkPairMarketplaceOffers(db, {
      accountId: "acc-1",
      variantId: "var-1",
      offerIds: ["off-1", "off-2", "off-3", "off-missing"],
      syncStockEnabled: false,
      initializeLocalStockFromOfferId: "off-3",
      idempotencyKey: "idem-1",
      actorId: "user-1",
      actorType: "USER",
    });

    expect(result.linkedCount).toBe(1);
    expect(result.alreadyLinkedCount).toBe(1);
    expect(result.conflictCount).toBe(1);
    expect(result.failedCount).toBe(1);
    expect(result.stockInitialized).toBe(true);
    expect(result.initializedFromOfferId).toBe("off-3");
    expect(result.results.map((r) => r.status)).toEqual([
      "already_linked",
      "conflict",
      "linked",
      "failed",
    ]);

    expect(state.insertedMovements).toHaveLength(1);
    expect(state.insertedMovements[0]).toMatchObject({
      type: "OPENING_BALANCE",
      deltaOnHand: 15,
      idempotencyKey: "idem-1",
    });
    expect(state.insertedLots).toHaveLength(1);
    expect(state.insertedLots[0]).toMatchObject({
      variantId: "var-1",
      sourceMovementId: "mov-1",
      expiresAt: null,
      initialQuantity: 15,
      remainingQuantity: 15,
    });
    expect(state.upsertedLevels).toHaveLength(1);
    expect(state.upsertedLevels[0]?.target).toEqual([
      inventoryLevels.accountId,
      inventoryLevels.variantId,
    ]);
  });

  it("handles concurrent 23505 race condition as conflict without aborting valid links", async () => {
    const state: MockDbState = {
      existingListings: [],
      existingLevel: { id: "lvl-1", onHand: 10, reserved: 0, stockVersion: 1 },
      priorMovements: [],
      priorReservation: false,
      simulateRaceForExternalOfferId: "EXT-2",
      insertedListings: [],
      insertedMovements: [],
      insertedLots: [],
      upsertedLevels: [],
    };

    const db = makeMockDb(state);
    const result = await bulkPairMarketplaceOffers(db, {
      accountId: "acc-1",
      variantId: "var-1",
      offerIds: ["off-1", "off-2"],
      syncStockEnabled: false,
      initializeLocalStockFromOfferId: "off-1",
      idempotencyKey: "idem-race",
    });

    expect(result.linkedCount).toBe(1);
    expect(result.conflictCount).toBe(1);
    // Existing non-zero stock must never be overwritten
    expect(result.stockInitialized).toBe(false);
    expect(state.insertedMovements).toHaveLength(0);
    expect(state.insertedLots).toHaveLength(0);
  });

  it("replays idempotently without creating duplicate OPENING_BALANCE movements", async () => {
    const state: MockDbState = {
      existingListings: [
        {
          id: "list-1",
          accountId: "acc-1",
          integrationId: "int-1",
          externalOfferId: "EXT-1",
          variantId: "var-1",
        },
      ],
      existingLevel: { id: "lvl-1", onHand: 25, reserved: 0, stockVersion: 1 },
      priorMovements: [{ id: "mov-1", idempotencyKey: "idem-1" }],
      priorReservation: false,
      insertedListings: [],
      insertedMovements: [],
      insertedLots: [],
      upsertedLevels: [],
    };

    const db = makeMockDb(state);
    const result = await bulkPairMarketplaceOffers(db, {
      accountId: "acc-1",
      variantId: "var-1",
      offerIds: ["off-1"],
      syncStockEnabled: false,
      initializeLocalStockFromOfferId: "off-1",
      idempotencyKey: "idem-1",
    });

    expect(result.alreadyLinkedCount).toBe(1);
    expect(result.stockInitialized).toBe(true);
    expect(state.insertedMovements).toHaveLength(0);
    expect(state.insertedLots).toHaveLength(0);
  });

  it("rejects ARCHIVED offers in pairMarketplaceOfferInTx and bulkPairMarketplaceOffers while allowing ENDED offers", async () => {
    const createSingleOfferDb = (publicationStatus: string) =>
      ({
        select: () => ({
          from: (table: unknown) => {
            const makeChain = (rows: unknown[]) => ({
              where: () => ({
                limit: async () => rows,
                then: (resolve: (value: unknown[]) => void) => resolve(rows),
              }),
            });
            if (table === productVariants) {
              return makeChain([{ id: "var-1" }]);
            }
            if (table === marketplaceOffers) {
              return makeChain([
                {
                  id: "off-status",
                  accountId: "acc-1",
                  integrationId: "int-1",
                  externalOfferId: "EXT-STATUS",
                  externalSku: "SKU-STATUS",
                  availableStock: 0,
                  publicationStatus,
                },
              ]);
            }
            if (table === integrations) {
              return makeChain([
                { id: "int-1", status: "ACTIVE", type: "MARKETPLACE" },
              ]);
            }
            if (table === variantInventoryRevisions) {
              return makeChain([{ revision: 0 }]);
            }
            return makeChain([]);
          },
        }),
        insert: () => ({
          values: () => ({
            returning: async () => [{ id: "listing-ended" }],
          }),
        }),
        transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
          fn(createSingleOfferDb(publicationStatus)),
      }) as unknown as DbClient;

    await expect(
      pairMarketplaceOfferInTx(
        createSingleOfferDb("ARCHIVED") as unknown as Parameters<
          typeof pairMarketplaceOfferInTx
        >[0],
        {
          accountId: "acc-1",
          offerId: "off-status",
          variantId: "var-1",
          syncStockEnabled: false,
        },
      ),
    ).rejects.toMatchObject({ code: "OFFER_ARCHIVED" });

    const bulkArchived = await bulkPairMarketplaceOffers(
      createSingleOfferDb("ARCHIVED"),
      {
        accountId: "acc-1",
        variantId: "var-1",
        offerIds: ["off-status"],
        syncStockEnabled: false,
        idempotencyKey: "idem-archived",
      },
    );
    expect(bulkArchived.failedCount).toBe(1);
    expect(bulkArchived.results[0]).toMatchObject({
      offerId: "off-status",
      status: "failed",
      reason: "Archived marketplace offers cannot be paired.",
    });

    const bulkEnded = await bulkPairMarketplaceOffers(
      createSingleOfferDb("ENDED"),
      {
        accountId: "acc-1",
        variantId: "var-1",
        offerIds: ["off-status"],
        syncStockEnabled: false,
        idempotencyKey: "idem-ended",
      },
    );
    expect(bulkEnded.linkedCount).toBe(1);
    expect(bulkEnded.results[0]?.status).toBe("linked");
  });
});
