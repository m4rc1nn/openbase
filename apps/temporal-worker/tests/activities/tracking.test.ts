import { describe, it, expect, vi } from "vitest";
import { OrderStatus } from "@openbase/contracts";
import { CredentialVault } from "@openbase/integrations-core";
import {
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
} from "@openbase/integration-allegro";
import type { ActivityContext } from "../../src/activities/context";
import {
  mapCarrierTrackingToShipmentStatus,
  syncCarrierTrackingBatch,
  syncShipmentTracking,
} from "../../src/activities/tracking";
import { reconcileCancelledAllegroShipments } from "../../src/activities/tracking/allegro-reconciliation";

describe("tracking activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("maps carrier tracking statuses cleanly", () => {
    expect(mapCarrierTrackingToShipmentStatus("DELIVERED", false)).toBe(
      "DELIVERED",
    );
    expect(mapCarrierTrackingToShipmentStatus("IN_TRANSIT", true)).toBe(
      "DELIVERED",
    );
    expect(mapCarrierTrackingToShipmentStatus("IN_TRANSIT", false)).toBe(
      "IN_TRANSIT",
    );
    expect(
      mapCarrierTrackingToShipmentStatus("AVAILABLE_FOR_PICKUP", false),
    ).toBe("IN_TRANSIT");
    expect(mapCarrierTrackingToShipmentStatus("PENDING", false)).toBeNull();
  });

  it("transitions DISPATCHED order to DELIVERED when all active shipments are delivered", async () => {
    const encrypted = vault.encrypt({
      accessToken: "allegro-token",
      refreshToken: "allegro-refresh",
      tokenExpiresAt: Date.now() + 60 * 60 * 1000,
    });

    const txOrderUpdates: unknown[] = [];
    const txHistoryInserts: unknown[] = [];
    const txShipmentUpdates: unknown[] = [];

    const mockTx = {
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
          if ("trackingNumber" in payload || !("status" in payload)) {
            txShipmentUpdates.push(payload);
          } else if (
            payload["status"] === "IN_TRANSIT" ||
            payload["status"] === "DELIVERED"
          ) {
            if (txShipmentUpdates.length === 0) {
              txShipmentUpdates.push(payload);
            } else {
              txOrderUpdates.push(payload);
            }
          }
          return {
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([{ id: "updated-1" }]),
            }),
          };
        }),
      })),
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              for: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValue([
                    { id: "order-1", status: OrderStatus.DISPATCHED },
                  ]),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi
              .fn()
              .mockResolvedValue([{ id: "ship-1", status: "DELIVERED" }]),
          }),
        }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockImplementation((payload: unknown) => {
          txHistoryInserts.push(payload);
          return Promise.resolve([]);
        }),
      }),
    };

    const mockDb = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              innerJoin: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  orderBy: vi.fn().mockReturnValue({
                    limit: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      id: "ship-1",
                      accountId: "acc-1",
                      orderId: "order-1",
                      integrationId: "wza-1",
                      carrier: "INPOST",
                      trackingNumber: "WB-1",
                      status: "IN_TRANSIT",
                      metadata: {
                        source: "ALLEGRO_WZA",
                        allegroCarrierId: "INPOST",
                      },
                      orderIntegrationId: "allegro-1",
                    },
                  ]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              {
                id: "wza-1",
                accountId: "acc-1",
                provider: "ALLEGRO_WZA",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: { linkedMarketplaceIntegrationId: "allegro-1" },
              },
              {
                id: "allegro-1",
                accountId: "acc-1",
                provider: "ALLEGRO",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: { sandbox: true },
              },
            ]),
          }),
        }),
      transaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
    } as unknown as ActivityContext["db"];

    const wzaAdapter = new AllegroWzaCourierAdapter();
    vi.spyOn(wzaAdapter, "getCarrierTracking").mockResolvedValue({
      carrierId: "INPOST",
      waybills: [
        {
          waybill: "WB-1",
          trackingDetails: {
            statuses: [
              { code: "DELIVERED", occurredAt: "2026-12-08T12:00:00Z" },
            ],
          },
        },
      ],
    });

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(wzaAdapter),
      getMarketplace: vi.fn(),
    } as unknown as ActivityContext["registry"];

    const result = await syncShipmentTracking({
      db: mockDb,
      vault,
      registry: mockRegistry,
    });

    expect(result).toEqual({
      checkedShipments: 1,
      updatedShipments: 1,
      deliveredOrders: 1,
      errors: 0,
      hasMoreBackfill: false,
    });
    expect(txOrderUpdates).toContainEqual(
      expect.objectContaining({ status: OrderStatus.DELIVERED }),
    );
    expect(txHistoryInserts).toContainEqual(
      expect.objectContaining({
        orderId: "order-1",
        previousStatus: OrderStatus.DISPATCHED,
        newStatus: OrderStatus.DELIVERED,
        actorId: "sync-tracking",
        actorType: "WORKFLOW",
      }),
    );
  });

  it("keeps multi-package order in DISPATCHED when one shipment is still IN_TRANSIT", async () => {
    const encrypted = vault.encrypt({
      accessToken: "allegro-token",
      refreshToken: "allegro-refresh",
      tokenExpiresAt: Date.now() + 60 * 60 * 1000,
    });

    const txHistoryInserts: unknown[] = [];

    const mockTx = {
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "ship-1" }]),
          }),
        }),
      }),
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              for: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValue([
                    { id: "order-1", status: OrderStatus.DISPATCHED },
                  ]),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              { id: "ship-1", status: "DELIVERED" },
              { id: "ship-2", status: "IN_TRANSIT" },
            ]),
          }),
        }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockImplementation((payload: unknown) => {
          txHistoryInserts.push(payload);
          return Promise.resolve([]);
        }),
      }),
    };

    const mockDb = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              innerJoin: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  orderBy: vi.fn().mockReturnValue({
                    limit: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      id: "ship-1",
                      accountId: "acc-1",
                      orderId: "order-multi",
                      integrationId: "wza-1",
                      carrier: "INPOST",
                      trackingNumber: "WB-1",
                      status: "IN_TRANSIT",
                      metadata: {
                        source: "ALLEGRO_WZA",
                        allegroCarrierId: "INPOST",
                      },
                      orderIntegrationId: "allegro-1",
                    },
                  ]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              {
                id: "wza-1",
                accountId: "acc-1",
                provider: "ALLEGRO_WZA",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: { linkedMarketplaceIntegrationId: "allegro-1" },
              },
              {
                id: "allegro-1",
                accountId: "acc-1",
                provider: "ALLEGRO",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: { sandbox: true },
              },
            ]),
          }),
        }),
      transaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
    } as unknown as ActivityContext["db"];

    const wzaAdapter = new AllegroWzaCourierAdapter();
    vi.spyOn(wzaAdapter, "getCarrierTracking").mockResolvedValue({
      carrierId: "INPOST",
      waybills: [
        {
          waybill: "WB-1",
          trackingDetails: {
            statuses: [{ code: "DELIVERED" }],
          },
        },
      ],
    });

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(wzaAdapter),
      getMarketplace: vi.fn(),
    } as unknown as ActivityContext["registry"];

    const result = await syncShipmentTracking({
      db: mockDb,
      vault,
      registry: mockRegistry,
    });

    expect(result).toEqual({
      checkedShipments: 1,
      updatedShipments: 1,
      deliveredOrders: 0,
      errors: 0,
      hasMoreBackfill: false,
    });
    expect(txHistoryInserts).toHaveLength(0);
  });

  it("batches >20 Allegro waybills into chunks of 20", async () => {
    const encrypted = vault.encrypt({
      accessToken: "allegro-token",
      refreshToken: "allegro-refresh",
      tokenExpiresAt: Date.now() + 60 * 60 * 1000,
    });

    const shipmentsList = Array.from({ length: 25 }, (_, i) => ({
      id: `ship-${i + 1}`,
      accountId: "acc-1",
      orderId: `order-${i + 1}`,
      integrationId: "wza-1",
      carrier: "DPD",
      trackingNumber: `WB-${i + 1}`,
      status: "CREATED" as const,
      metadata: { source: "ALLEGRO_WZA", allegroCarrierId: "DPD" },
      orderIntegrationId: "allegro-1",
    }));

    const mockDb = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              innerJoin: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  orderBy: vi.fn().mockReturnValue({
                    limit: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue(shipmentsList),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              {
                id: "wza-1",
                accountId: "acc-1",
                provider: "ALLEGRO_WZA",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: { linkedMarketplaceIntegrationId: "allegro-1" },
              },
              {
                id: "allegro-1",
                accountId: "acc-1",
                provider: "ALLEGRO",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: { sandbox: true },
              },
            ]),
          }),
        }),
    } as unknown as ActivityContext["db"];

    const wzaAdapter = new AllegroWzaCourierAdapter();
    const getTrackingSpy = vi
      .spyOn(wzaAdapter, "getCarrierTracking")
      .mockResolvedValue({ carrierId: "DPD", waybills: [] });

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(wzaAdapter),
      getMarketplace: vi.fn(),
    } as unknown as ActivityContext["registry"];

    const result = await syncShipmentTracking({
      db: mockDb,
      vault,
      registry: mockRegistry,
    });

    expect(result.checkedShipments).toBe(25);
    expect(getTrackingSpy).toHaveBeenCalledTimes(2);
    expect(getTrackingSpy.mock.calls[0]?.[2]).toHaveLength(20);
    expect(getTrackingSpy.mock.calls[1]?.[2]).toHaveLength(5);
  });

  it("skips shipments whose integration belongs to a different tenant accountId", async () => {
    const encrypted = vault.encrypt({
      accessToken: "token-other",
      baseUrl: "https://api.allegro.mock",
    });

    const mockDb = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      id: "ship-cross",
                      accountId: "acc-1",
                      orderId: "order-1",
                      integrationId: "wza-other-tenant",
                      carrier: "INPOST",
                      trackingNumber: "WB-CROSS",
                      status: "IN_TRANSIT",
                      metadata: { source: "ALLEGRO_WZA" },
                      orderIntegrationId: "allegro-other-tenant",
                    },
                  ]),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              {
                id: "wza-other-tenant",
                accountId: "acc-OTHER",
                provider: "ALLEGRO_WZA",
                status: "ACTIVE",
                encryptedCredentials: encrypted,
                config: {
                  linkedMarketplaceIntegrationId: "allegro-other-tenant",
                },
              },
            ]),
          }),
        }),
    } as unknown as ActivityContext["db"];

    const wzaAdapter = new AllegroWzaCourierAdapter();
    const getTrackingSpy = vi.spyOn(wzaAdapter, "getCarrierTracking");
    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(wzaAdapter),
      getMarketplace: vi.fn(),
    } as unknown as ActivityContext["registry"];

    const result = await syncCarrierTrackingBatch({
      db: mockDb,
      vault,
      registry: mockRegistry,
    });

    expect(result.checkedShipments).toBe(0);
    expect(getTrackingSpy).not.toHaveBeenCalled();
  });

  it("reconcileCancelledAllegroShipments cancels local CREATED shipments removed from Allegro seller panel while preserving active ones", async () => {
    const encrypted = vault.encrypt({
      accessToken: "token-allegro",
      baseUrl: "https://api.allegro.mock",
    });

    const updatedPayloads: Array<Record<string, unknown>> = [];
    const insertedAudits: Array<Record<string, unknown>> = [];

    const mockTx = {
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          updatedPayloads.push(vals);
          return {
            where: vi.fn().mockResolvedValue([]),
          };
        }),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          insertedAudits.push(vals);
          return Promise.resolve([]);
        }),
      })),
    };

    const mockDb = {
      select: vi.fn().mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      shipmentId: "ship-deleted",
                      accountId: "acc-1",
                      orderId: "ord-deleted",
                      externalShipmentId:
                        "QUxMRUdSTzpBRDBTUjJLNEpLTjZERk1YMg==",
                      trackingNumber: "AD0SR2K4JKN6DFMX2",
                      shipmentMetadata: { source: "ALLEGRO_EXISTING" },
                      externalOrderId: "cf-deleted",
                      integrationId: "allegro-1",
                      integrationProvider: "ALLEGRO",
                      encryptedCredentials: encrypted,
                      config: { sandbox: true },
                    },
                    {
                      shipmentId: "ship-active",
                      accountId: "acc-1",
                      orderId: "ord-active",
                      externalShipmentId: "wza-uuid-active",
                      trackingNumber: "WB-ACTIVE",
                      shipmentMetadata: {
                        source: "ALLEGRO_WZA",
                        createdShipmentIds: ["wza-uuid-active"],
                      },
                      externalOrderId: "cf-active",
                      integrationId: "allegro-1",
                      integrationProvider: "ALLEGRO",
                      encryptedCredentials: encrypted,
                      config: { sandbox: true },
                    },
                  ]),
                }),
              }),
            }),
          }),
        }),
      }),
      transaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
    } as unknown as ActivityContext["db"];

    const allegroAdapter = new AllegroMarketplaceAdapter();
    vi.spyOn(allegroAdapter, "getExistingOrderShipments").mockImplementation(
      async (_creds, externalOrderId) => {
        if (externalOrderId === "cf-deleted") {
          return [];
        }
        return [
          {
            id: "wza-uuid-active",
            waybill: "WB-ACTIVE",
            carrierId: "INPOST",
            carrierName: "INPOST",
          },
        ];
      },
    );

    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue(allegroAdapter),
      getCourier: vi.fn(),
    } as unknown as ActivityContext["registry"];

    const errors = await reconcileCancelledAllegroShipments({
      db: mockDb,
      vault,
      registry: mockRegistry,
    });

    expect(errors).toBe(0);
    expect(updatedPayloads).toHaveLength(2);
    expect(updatedPayloads[0]).toEqual(
      expect.objectContaining({ status: "CANCELLED" }),
    );
    expect(updatedPayloads[1]).toEqual(
      expect.objectContaining({ status: "CANCELLED" }),
    );
    expect(insertedAudits).toHaveLength(1);
    expect(insertedAudits[0]).toEqual(
      expect.objectContaining({
        action: "SHIPMENT_CANCELLED",
        resourceId: "ord-deleted",
      }),
    );
  });

  it("reconcileCancelledAllegroShipments does NOT cancel ALLEGRO_WZA ORLEN shipment when checkout-form returns AD0 wrapper waybill", async () => {
    const encrypted = vault.encrypt({
      accessToken: "token-allegro",
      baseUrl: "https://api.allegro.mock",
    });

    const mockTx = {
      update: vi.fn(),
      insert: vi.fn(),
    };

    const mockDb = {
      select: vi.fn().mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      shipmentId: "ship-wza-orlen",
                      accountId: "acc-1",
                      orderId: "ord-orlen",
                      externalShipmentId:
                        "9a3ee9d5-6697-400f-a0b0-5d79ddeca66a",
                      trackingNumber: "3401013010920",
                      shipmentMetadata: {
                        source: "ALLEGRO_WZA",
                        createdShipmentIds: [
                          "9a3ee9d5-6697-400f-a0b0-5d79ddeca66a",
                        ],
                      },
                      createdAt: new Date(Date.now() - 5 * 60 * 1000),
                      externalOrderId: "cf-orlen",
                      integrationId: "allegro-1",
                      integrationProvider: "ALLEGRO",
                      encryptedCredentials: encrypted,
                      config: { sandbox: true },
                    },
                  ]),
                }),
              }),
            }),
          }),
        }),
      }),
      transaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
    } as unknown as ActivityContext["db"];

    const allegroAdapter = new AllegroMarketplaceAdapter();
    vi.spyOn(allegroAdapter, "getExistingOrderShipments").mockResolvedValue([
      {
        id: "QUxMRUdSTzpBRDBUN1BWOVNTM0QxR1pNTA==",
        waybill: "AD0T7PV9SS3D1GZML",
        carrierId: "ALLEGRO",
        carrierName: "ALLEGRO",
      },
    ]);

    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue(allegroAdapter),
      getCourier: vi.fn(),
    } as unknown as ActivityContext["registry"];

    const errors = await reconcileCancelledAllegroShipments({
      db: mockDb,
      vault,
      registry: mockRegistry,
    });

    expect(errors).toBe(0);
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(mockTx.update).not.toHaveBeenCalled();
  });
});
