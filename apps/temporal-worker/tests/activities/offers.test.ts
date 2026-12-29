import { describe, it, expect, vi } from "vitest";
import { CredentialVault } from "@openbase/integrations-core";
import {
  marketplaceOffers,
  marketplaceOfferSyncRuns,
} from "@openbase/database";
import type { Client } from "@temporalio/client";
import type { ActivityContext } from "../../src/activities/context";
import {
  archiveMissingMarketplaceOffers,
  ensureOfferSyncSchedule,
  syncMarketplaceOffersPage,
} from "../../src/activities/offers";

describe("offer sync activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("upserts returned offers with lastFetchedAt >= syncStartedAtIso and returns syncStartedAtIso", async () => {
    const insertedValues: Array<Record<string, unknown>> = [];
    const onConflictUpdateSets: Array<Record<string, unknown>> = [];
    const syncRunUpdates: Array<Record<string, unknown>> = [];

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "int-1",
                accountId: "acc-1",
                type: "MARKETPLACE",
                status: "ACTIVE",
                provider: "ALLEGRO",
                encryptedCredentials: vault.encrypt({ accessToken: "tok" }),
                config: {},
              },
            ]),
          }),
        }),
      }),
      insert: vi.fn().mockImplementation((table: unknown) => ({
        values: vi
          .fn()
          .mockImplementation((values: Array<Record<string, unknown>>) => {
            if (table === marketplaceOffers) {
              insertedValues.push(...values);
            }
            return {
              onConflictDoUpdate: vi
                .fn()
                .mockImplementation(
                  (opts: { set: Record<string, unknown> }) => {
                    onConflictUpdateSets.push(opts.set);
                    return Promise.resolve([]);
                  },
                ),
            };
          }),
      })),
      update: vi.fn().mockImplementation((table: unknown) => ({
        set: vi.fn().mockImplementation((values: Record<string, unknown>) => {
          if (table === marketplaceOfferSyncRuns) {
            syncRunUpdates.push(values);
          }
          return {
            where: vi.fn().mockResolvedValue([]),
          };
        }),
      })),
    } as unknown as ActivityContext["db"];

    const fetchOffers = vi.fn().mockResolvedValue({
      offers: [
        {
          externalOfferId: "offer-101",
          externalSku: "SKU-101",
          name: "Test Offer",
          ean: null,
          priceGross: "19.99",
          currency: "PLN",
          vatRate: null,
          stock: 7,
          publicationStatus: "ACTIVE",
          imageUrl: null,
        },
      ],
      nextCursor: undefined,
    });

    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        fetchOffers,
      }),
    } as unknown as ActivityContext["registry"];

    const result = await syncMarketplaceOffersPage(
      {
        db: mockDb,
        vault,
        registry: mockRegistry,
      },
      {
        integrationId: "int-1",
        syncRunId: "run-1",
        offset: 0,
      },
    );

    expect(result.hasMore).toBe(false);
    expect(result.fetchedCount).toBe(1);
    expect(result.nextOffset).toBe(1);
    expect(Number.isNaN(Date.parse(result.syncStartedAtIso))).toBe(false);
    expect(insertedValues).toHaveLength(1);
    expect(
      (insertedValues[0]?.lastFetchedAt as Date).getTime(),
    ).toBeGreaterThanOrEqual(Date.parse(result.syncStartedAtIso));
    expect(onConflictUpdateSets).toHaveLength(1);
    expect(syncRunUpdates).toHaveLength(2);
  });

  it("marks previously synced offers not seen in the current run as ARCHIVED with zero stock", async () => {
    const updateCalls: Array<{ table: unknown; values: unknown }> = [];
    const mockDb = {
      update: vi.fn().mockImplementation((table: unknown) => ({
        set: vi.fn().mockImplementation((values: unknown) => {
          updateCalls.push({ table, values });
          return {
            where: vi.fn().mockReturnValue({
              returning: vi
                .fn()
                .mockResolvedValue([
                  { id: "offer-row-1" },
                  { id: "offer-row-2" },
                ]),
            }),
          };
        }),
      })),
    } as unknown as ActivityContext["db"];

    const result = await archiveMissingMarketplaceOffers(
      {
        db: mockDb,
        registry: {} as ActivityContext["registry"],
      },
      {
        integrationId: "int-1",
        syncStartedAtIso: "2026-12-01T20:00:00.000Z",
      },
    );

    expect(result).toEqual({ archivedCount: 2 });
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]?.table).toBe(marketplaceOffers);
    expect(updateCalls[0]?.values).toMatchObject({
      publicationStatus: "ARCHIVED",
      availableStock: 0,
    });
  });

  it("rejects invalid syncStartedAtIso timestamps in archiveMissingMarketplaceOffers", async () => {
    await expect(
      archiveMissingMarketplaceOffers(
        {
          db: {} as ActivityContext["db"],
          registry: {} as ActivityContext["registry"],
        },
        {
          integrationId: "int-1",
          syncStartedAtIso: "not-a-timestamp",
        },
      ),
    ).rejects.toThrow(/Invalid syncStartedAtIso/);
  });

  it("ensures recurring offer sync schedule using the shared Temporal client without closing it per call", async () => {
    const createScheduleMock = vi.fn().mockResolvedValue({ id: "handle" });
    const closeMock = vi.fn().mockResolvedValue(undefined);
    const mockClient = {
      schedule: { create: createScheduleMock },
      connection: { close: closeMock },
    } as unknown as Client;

    await ensureOfferSyncSchedule(
      {
        registry: {} as ActivityContext["registry"],
        getTemporalClient: vi.fn().mockResolvedValue(mockClient),
      },
      { integrationId: "int-55" },
    );

    expect(createScheduleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-offers-schedule:int-55",
        action: expect.objectContaining({
          workflowType: "syncMarketplaceOffersWorkflow",
          workflowId: "sync-offers:int-55",
        }),
      }),
    );
    expect(closeMock).not.toHaveBeenCalled();
  });

  it("preserves opaque non-numeric string cursors without NaN nextOffset in syncMarketplaceOffersPage", async () => {
    const syncRunUpdates: Array<Record<string, unknown>> = [];
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "int-erli",
                accountId: "acc-1",
                type: "MARKETPLACE",
                status: "ACTIVE",
                provider: "ERLI",
                encryptedCredentials: vault.encrypt({ apiKey: "erli-key" }),
                config: {},
              },
            ]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoUpdate: vi.fn().mockResolvedValue([]),
        }),
      }),
      update: vi.fn().mockImplementation((table: unknown) => ({
        set: vi.fn().mockImplementation((values: Record<string, unknown>) => {
          if (table === marketplaceOfferSyncRuns) {
            syncRunUpdates.push(values);
          }
          return { where: vi.fn().mockResolvedValue([]) };
        }),
      })),
    } as unknown as ActivityContext["db"];

    const fetchOffers = vi.fn().mockResolvedValue({
      offers: [
        {
          externalOfferId: "EXT-200",
          externalSku: "SKU-200",
          name: "Erli Offer",
          ean: null,
          priceGross: "49.00",
          currency: "PLN",
          vatRate: "23",
          stock: 3,
          publicationStatus: "ACTIVE",
          imageUrl: null,
        },
      ],
      nextCursor: "EXT-200",
    });

    const result = await syncMarketplaceOffersPage(
      {
        db: mockDb,
        vault,
        registry: {
          getMarketplace: vi.fn().mockReturnValue({ fetchOffers }),
          getPlugin: vi.fn().mockReturnValue(undefined),
        } as unknown as ActivityContext["registry"],
      },
      {
        integrationId: "int-erli",
        syncRunId: "sync-run-1",
        offset: 0,
        cursor: "EXT-100",
      },
    );

    expect(fetchOffers).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "erli-key" }),
      "EXT-100",
    );
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe("EXT-200");
    expect(result.nextOffset).toBe(1);
    expect(Number.isNaN(result.nextOffset)).toBe(false);
    expect(syncRunUpdates[1]).toMatchObject({
      lastProcessedCursor: "EXT-200",
    });
  });
});
