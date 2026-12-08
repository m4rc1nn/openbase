import { describe, it, expect, vi } from "vitest";
import { integrations } from "@openbase/database";
import {
  fetchMarketplaceOrders,
  markIntegrationSynced,
  persistOrders,
  resolveInboundOrderStatus,
  resolveOrderSyncSince,
  startOrderSyncRun,
  syncOrdersPage,
} from "../../src/activities/orders";
import type { ActivityContext } from "../../src/activities/context";
import { CredentialVault } from "@openbase/integrations-core";
import {
  OrderStatus,
  PaymentStatus,
  type CreateOrderRequest,
} from "@openbase/contracts";

describe("orders activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("throws when database is not available", async () => {
    const context: ActivityContext = {
      db: undefined,
      vault,
    };

    await expect(
      fetchMarketplaceOrders(context, {
        integrationId: "test-integration-id",
      }),
    ).rejects.toThrow("Database client is not available");
  });

  it("throws when integration is not found in database", async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      registry: {
        getMarketplace: vi.fn(),
      } as unknown as ActivityContext["registry"],
    };

    await expect(
      fetchMarketplaceOrders(context, {
        integrationId: "non-existent-id",
      }),
    ).rejects.toThrow("was not found");
  });

  it("throws when integration is inactive", async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "integration-inactive",
              status: "INACTIVE",
              provider: "ALLEGRO",
            },
          ]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      registry: {
        getMarketplace: vi.fn(),
      } as unknown as ActivityContext["registry"],
    };

    await expect(
      fetchMarketplaceOrders(context, {
        integrationId: "integration-inactive",
      }),
    ).rejects.toThrow("is not active");
  });

  it("decrypts credentials and delegates to registered marketplace adapter", async () => {
    const encrypted = vault.encrypt({
      accessToken: "allegro-secret-token",
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "integration-123",
              accountId: "account-456",
              status: "ACTIVE",
              provider: "ALLEGRO",
              encryptedCredentials: encrypted,
            },
          ]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const mockFetchOrders = vi.fn().mockResolvedValue({
      orders: [
        {
          accountId: "account-456",
          integrationId: "integration-123",
          externalOrderId: "allegro-order-1",
          status: OrderStatus.PAID,
          paymentStatus: PaymentStatus.PAID,
          customerName: "Jan Kowalski",
          customerEmail: "jan@example.com",
          deliveryAddress: {
            name: "Jan Kowalski",
            street: "Prosta",
            buildingNumber: "1",
            postalCode: "00-001",
            city: "Warszawa",
            countryCode: "PL",
          },
          totalGross: 99.99,
          currency: "PLN",
          items: [],
        },
      ],
      nextCursor: "100",
    });

    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        id: "ALLEGRO",
        fetchOrders: mockFetchOrders,
      }),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      registry: mockRegistry,
    };

    const result = await fetchMarketplaceOrders(context, {
      integrationId: "integration-123",
      sinceIso: "2026-01-01T00:00:00.000Z",
    });

    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]?.externalOrderId).toBe("allegro-order-1");
    expect(result.nextCursor).toBe("100");
    expect(mockFetchOrders).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "allegro-secret-token",
        accountId: "account-456",
        integrationId: "integration-123",
      }),
      new Date("2026-01-01T00:00:00.000Z"),
      undefined,
    );
  });

  it("handles persistOrders with empty orders safely", async () => {
    const mockDb = {} as unknown as ActivityContext["db"];
    const context: ActivityContext = { db: mockDb };

    const result = await persistOrders(context, {
      integrationId: "integration-123",
      orders: [],
    });

    expect(result.persistedCount).toBe(0);
    expect(result.insertedIds).toHaveLength(0);
  });

  it("persists new orders and order items in a transaction", async () => {
    const emptyWhereResult = Object.assign(Promise.resolve([]), {
      limit: vi.fn().mockResolvedValue([]),
    });
    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue(emptyWhereResult),
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue(emptyWhereResult),
          }),
        }),
      }),
      insert: vi
        .fn()
        .mockReturnValueOnce({
          values: vi.fn().mockReturnValue({
            returning: vi
              .fn()
              .mockResolvedValue([
                { id: "order-uuid-1", externalOrderId: "ext-1" },
              ]),
          }),
        })
        .mockReturnValue({
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([
              {
                id: "item-uuid-1",
                orderId: "order-uuid-1",
                sku: "SKU-1",
                ean: null,
                quantity: 2,
                metadata: {},
              },
            ]),
          }),
        }),
      delete: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    };

    const mockDb = {
      transaction: vi.fn().mockImplementation(async (callback) => {
        return callback(mockTx);
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = { db: mockDb };

    const sampleOrder: CreateOrderRequest = {
      accountId: "acc-1",
      integrationId: "int-1",
      externalOrderId: "ext-1",
      status: OrderStatus.PAID,
      paymentStatus: PaymentStatus.PAID,
      customerName: "Jan Kowalski",
      customerEmail: "jan@example.com",
      deliveryAddress: {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "1",
        postalCode: "00-001",
        city: "Warszawa",
        countryCode: "PL",
      },
      totalGross: 50.0,
      currency: "PLN",
      items: [
        {
          sku: "SKU-1",
          name: "Item 1",
          quantity: 2,
          unitPriceGross: 25.0,
        },
      ],
    };

    const result = await persistOrders(context, {
      integrationId: "int-1",
      orders: [sampleOrder],
    });

    expect(result.persistedCount).toBe(1);
    expect(result.insertedIds).toEqual(["order-uuid-1"]);
    expect(mockDb?.transaction).toHaveBeenCalled();
    // persistOrders must not update lastSyncAt prematurely
    expect(mockTx.update).not.toHaveBeenCalledWith(integrations);
  });

  it("resolves inbound order status transitions and cancellation conflicts purely", () => {
    const nowIso = "2026-11-28T16:00:00.000Z";

    expect(
      resolveInboundOrderStatus(OrderStatus.NEW, OrderStatus.PAID, nowIso),
    ).toEqual({
      status: OrderStatus.PAID,
      changed: true,
    });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.PAID,
        OrderStatus.CANCELLED,
        nowIso,
      ),
    ).toEqual({
      status: OrderStatus.CANCELLED,
      changed: true,
    });

    expect(
      resolveInboundOrderStatus(OrderStatus.PACKED, OrderStatus.PAID, nowIso),
    ).toEqual({
      status: OrderStatus.PACKED,
      changed: false,
    });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.DISPATCHED,
        OrderStatus.CANCELLED,
        nowIso,
      ),
    ).toEqual({
      status: OrderStatus.DISPATCHED,
      changed: false,
      conflict: {
        type: "MARKETPLACE_CANCELLATION_CONFLICT",
        existingStatus: OrderStatus.DISPATCHED,
        incomingStatus: OrderStatus.CANCELLED,
        detectedAt: nowIso,
      },
    });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.RETURNED,
        OrderStatus.CANCELLED,
        nowIso,
      ).conflict?.existingStatus,
    ).toBe(OrderStatus.RETURNED);
  });

  it("preserves PACKED status on cancellation conflict and avoids duplicate conflict metadata", async () => {
    let updatedPayload: Record<string, unknown> | undefined;
    const existingConflict = {
      type: "MARKETPLACE_CANCELLATION_CONFLICT",
      existingStatus: OrderStatus.PACKED,
      incomingStatus: OrderStatus.CANCELLED,
      detectedAt: "2026-11-28T15:00:00.000Z",
    };

    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "order-packed-1",
              externalOrderId: "ext-packed-1",
              status: OrderStatus.PACKED,
              metadata: { marketplaceConflict: existingConflict },
            },
          ]),
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
          updatedPayload = payload;
          return {
            where: vi.fn().mockResolvedValue([]),
          };
        }),
      }),
      delete: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue([]),
      }),
    };

    const mockDb = {
      transaction: vi.fn().mockImplementation(async (callback) => {
        return callback(mockTx);
      }),
    } as unknown as ActivityContext["db"];

    await persistOrders(
      { db: mockDb },
      {
        integrationId: "int-1",
        orders: [
          {
            accountId: "acc-1",
            integrationId: "int-1",
            externalOrderId: "ext-packed-1",
            status: OrderStatus.CANCELLED,
            paymentStatus: PaymentStatus.PAID,
            customerName: "Jan Kowalski",
            customerEmail: "jan@example.com",
            deliveryAddress: {
              name: "Jan Kowalski",
              street: "Prosta",
              buildingNumber: "1",
              postalCode: "00-001",
              city: "Warszawa",
              countryCode: "PL",
            },
            totalGross: 50.0,
            currency: "PLN",
            items: [],
          },
        ],
      },
    );

    expect(updatedPayload?.["status"]).toBe(OrderStatus.PACKED);
    expect(
      (updatedPayload?.["metadata"] as Record<string, unknown>)?.[
        "marketplaceConflict"
      ],
    ).toEqual(existingConflict);
  });

  it("computes sync lookback using 5m overlap buffer or 30d initial window and updates lastSyncAt on completion", async () => {
    const now = new Date("2026-11-28T16:00:00.000Z");

    expect(
      resolveOrderSyncSince({
        lastSyncAt: null,
        initialLookbackDays: 30,
        now,
      }).toISOString(),
    ).toBe("2026-10-29T16:00:00.000Z");

    expect(
      resolveOrderSyncSince({
        lastSyncAt: new Date("2026-11-28T15:50:00.000Z"),
        initialLookbackDays: 30,
        now,
      }).toISOString(),
    ).toBe("2026-11-28T15:45:00.000Z");

    const setMock = vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue([]),
    });
    const mockDb = {
      update: vi.fn().mockReturnValue({ set: setMock }),
    } as unknown as ActivityContext["db"];

    await markIntegrationSynced(
      { db: mockDb },
      {
        integrationId: "int-1",
        syncedAtIso: "2026-11-28T16:05:00.000Z",
      },
    );

    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({
        lastSyncAt: new Date("2026-11-28T16:05:00.000Z"),
      }),
    );
  });

  it("skips scheduled startOrderSyncRun cleanly when an active run already exists", async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: "int-1",
                accountId: "acc-1",
                status: "ACTIVE",
                type: "MARKETPLACE",
              },
            ]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const result = await startOrderSyncRun(
      {
        db: mockDb,
        registry: {} as ActivityContext["registry"],
        storage: {} as ActivityContext["storage"],
      },
      {
        integrationId: "int-1",
        workflowId: "sync-orders:int-1-2026-12-04T22:25:00Z",
      },
    );

    expect(result).toEqual({ syncRunId: undefined, skipped: true });
  });

  it("keeps syncOrdersPage idempotent on post-commit crash retry without duplicating writes or counters", async () => {
    const encrypted = vault.encrypt({ accessToken: "allegro-secret-token" });
    const txInsertMock = vi.fn();
    const txUpdateMock = vi.fn();

    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            for: vi.fn().mockResolvedValue([
              {
                id: "run-1",
                status: "RUNNING",
                pagesProcessed: 1, // Page 0 already committed!
                lastProcessedCursor: "100",
              },
            ]),
          }),
        }),
      }),
      insert: txInsertMock,
      update: txUpdateMock,
    };

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "int-1",
              accountId: "acc-1",
              status: "ACTIVE",
              provider: "ALLEGRO",
              encryptedCredentials: encrypted,
              lastSyncAt: null,
              config: { sandbox: false },
            },
          ]),
        }),
      }),
      transaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
    } as unknown as ActivityContext["db"];

    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        id: "ALLEGRO",
        fetchOrders: vi.fn().mockResolvedValue({
          orders: [
            {
              accountId: "acc-1",
              integrationId: "int-1",
              externalOrderId: "ext-1",
              status: OrderStatus.PAID,
              paymentStatus: PaymentStatus.PAID,
              customerName: "Jan",
              customerEmail: "jan@example.com",
              deliveryAddress: {
                name: "Jan",
                street: "Prosta",
                buildingNumber: "1",
                postalCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
              totalGross: 50,
              currency: "PLN",
              items: [],
            },
          ],
          nextCursor: "100",
        }),
      }),
    } as unknown as ActivityContext["registry"];

    const res = await syncOrdersPage(
      {
        db: mockDb,
        vault,
        registry: mockRegistry,
        storage: {} as ActivityContext["storage"],
      },
      {
        integrationId: "int-1",
        syncRunId: "run-1",
        sinceIso: "2026-12-01T00:00:00.000Z",
        pageIndex: 0,
      },
    );

    expect(res.alreadyRecorded).toBe(true);
    expect(res.fetchedCount).toBe(0);
    expect(res.persistedCount).toBe(0);
    expect(res.nextCursor).toBe("100");
    expect(txInsertMock).not.toHaveBeenCalled();
    expect(txUpdateMock).not.toHaveBeenCalled();
  });

  it("allows forward marketplace transitions on protected orders while blocking backward regressions", () => {
    const nowIso = "2026-12-08T18:00:00.000Z";

    expect(
      resolveInboundOrderStatus(
        OrderStatus.PACKED,
        OrderStatus.DISPATCHED,
        nowIso,
      ),
    ).toEqual({ status: OrderStatus.DISPATCHED, changed: true });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.DISPATCHED,
        OrderStatus.DELIVERED,
        nowIso,
      ),
    ).toEqual({ status: OrderStatus.DELIVERED, changed: true });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.DISPATCHED,
        OrderStatus.RETURNED,
        nowIso,
      ),
    ).toEqual({ status: OrderStatus.RETURNED, changed: true });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.DELIVERED,
        OrderStatus.RETURNED,
        nowIso,
      ),
    ).toEqual({ status: OrderStatus.RETURNED, changed: true });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.DISPATCHED,
        OrderStatus.PACKED,
        nowIso,
      ),
    ).toEqual({ status: OrderStatus.DISPATCHED, changed: false });

    expect(
      resolveInboundOrderStatus(
        OrderStatus.DELIVERED,
        OrderStatus.DISPATCHED,
        nowIso,
      ),
    ).toEqual({ status: OrderStatus.DELIVERED, changed: false });
  });

  it("writes initial status history for newly imported orders and skips duplicates when unchanged", async () => {
    const insertedPayloads: unknown[] = [];
    const emptyWhereResult = Object.assign(Promise.resolve([]), {
      limit: vi.fn().mockResolvedValue([]),
    });

    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue(emptyWhereResult),
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue(emptyWhereResult),
          }),
        }),
      }),
      insert: vi
        .fn()
        .mockReturnValueOnce({
          values: vi.fn().mockImplementation((payload: unknown) => {
            insertedPayloads.push(payload);
            return {
              returning: vi
                .fn()
                .mockResolvedValue([
                  { id: "order-new-1", externalOrderId: "ext-new-1" },
                ]),
            };
          }),
        })
        .mockReturnValue({
          values: vi.fn().mockImplementation((payload: unknown) => {
            insertedPayloads.push(payload);
            return {
              returning: vi.fn().mockResolvedValue([]),
            };
          }),
        }),
      delete: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    };

    const mockDb = {
      transaction: vi.fn().mockImplementation(async (callback) => {
        return callback(mockTx);
      }),
    } as unknown as ActivityContext["db"];

    await persistOrders(
      { db: mockDb },
      {
        integrationId: "int-1",
        orders: [
          {
            accountId: "acc-1",
            integrationId: "int-1",
            externalOrderId: "ext-new-1",
            status: OrderStatus.PAID,
            paymentStatus: PaymentStatus.PAID,
            customerName: "Jan Kowalski",
            customerEmail: "jan@example.com",
            deliveryAddress: {
              name: "Jan Kowalski",
              street: "Prosta",
              buildingNumber: "1",
              postalCode: "00-001",
              city: "Warszawa",
              countryCode: "PL",
            },
            totalGross: 50,
            currency: "PLN",
            items: [],
            metadata: { allegroFulfillmentStatus: "PROCESSING" },
          },
        ],
      },
    );

    expect(insertedPayloads.length).toBeGreaterThanOrEqual(2);
    expect(insertedPayloads[1]).toEqual([
      expect.objectContaining({
        orderId: "order-new-1",
        previousStatus: OrderStatus.PAID,
        newStatus: OrderStatus.PAID,
        actorId: "sync-orders",
        actorType: "WORKFLOW",
      }),
    ]);
  });
});
