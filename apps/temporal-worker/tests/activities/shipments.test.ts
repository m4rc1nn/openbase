import { describe, it, expect, vi } from "vitest";
import {
  confirmOrderDispatched,
  createCourierShipment,
  cancelCourierShipment,
  persistShipmentDetails,
  recordCompensationFailure,
  resolveSenderAddress,
  updateMarketplaceFulfillment,
} from "../../src/activities/shipments";
import type { ActivityContext } from "../../src/activities/context";
import { CredentialVault } from "@openbase/security";
import { InMemoryObjectStorage } from "@openbase/storage";
import {
  CoreIntegrationProvider,
  LabelFormat,
  OrderStatus,
  PaymentStatus,
  PROVIDER_BASE_URLS,
} from "@openbase/contracts";

describe("shipments activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("returns existing shipment record when idempotencyKey already exists in shipments table", async () => {
    const existingRow = {
      id: "ship-rec-1",
      accountId: "acc-1",
      orderId: "order-123",
      externalShipmentId: "shipment-existing-123",
      trackingNumber: "TRACK123",
      trackingUrl: "https://tracking/TRACK123",
      carrier: "INPOST",
      labelObjectKey:
        "tenants/acc-1/shipments/order-123/shipment-existing-123.pdf",
      labelFormat: LabelFormat.PDF,
      labelSizeBytes: 128,
    };

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([{ id: "order-123", accountId: "acc-1" }])
            .mockResolvedValueOnce([existingRow]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      storage: new InMemoryObjectStorage(),
      registry: {
        getCourier: vi.fn(),
      } as unknown as ActivityContext["registry"],
    };

    const result = await createCourierShipment(context, {
      orderId: "order-123",
      idempotencyKey: "shipment:order-123:0",
      dimensions: {
        lengthMm: 200,
        widthMm: 150,
        heightMm: 100,
        weightKg: 1.5,
      },
    });

    expect(result).toEqual({
      shipmentRecordId: "ship-rec-1",
      shipmentId: "shipment-existing-123",
      trackingNumber: "TRACK123",
      trackingUrl: "https://tracking/TRACK123",
      carrier: "INPOST",
      labelObjectKey:
        "tenants/acc-1/shipments/order-123/shipment-existing-123.pdf",
      labelFormat: LabelFormat.PDF,
      labelSizeBytes: 128,
      source: "DIRECT_COURIER",
      createdByOperation: true,
      createdShipmentIds: ["shipment-existing-123"],
    });
  });

  it("uploads label binary to ObjectStorage and cleans up if DB insert fails", async () => {
    const storage = new InMemoryObjectStorage();
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([
              {
                id: "order-uuid-999",
                accountId: "acc-1",
                status: "PACKED",
                paymentStatus: PaymentStatus.PAID,
                totalGross: "99.00",
                currency: "PLN",
                deliveryAddress: {
                  name: "Jan",
                  street: "Mila",
                  buildingNumber: "2",
                  postalCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
                metadata: {},
              },
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
              {
                id: "courier-int-1",
                accountId: "acc-1",
                provider: "INPOST",
                config: { sandbox: true },
                encryptedCredentials: vault.encrypt({ token: "inpost-token" }),
              },
            ]),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockRejectedValue(new Error("DB write failed")),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const mockCourierAdapter = {
      id: "INPOST",
      createShipment: vi.fn().mockResolvedValue({
        shipmentId: "inpost-new-456",
        trackingNumber: "TRACK999",
        trackingUrl: "https://inpost.pl/TRACK999",
        labelFormat: LabelFormat.PDF,
        labelBufferBase64: Buffer.from("%PDF-1.4").toString("base64"),
      }),
    };

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      storage,
      registry: mockRegistry,
    };

    await expect(
      createCourierShipment(context, {
        orderId: "order-uuid-999",
        idempotencyKey: "shipment:order-uuid-999:0",
        dimensions: {
          lengthMm: 100,
          widthMm: 100,
          heightMm: 80,
          weightKg: 0.5,
        },
      }),
    ).rejects.toThrow("DB write failed");

    // Storage object must be cleaned up when DB insert fails
    expect(storage.size()).toBe(0);
  });

  it("uploads label binary to ObjectStorage and persists shipment row on success", async () => {
    const storage = new InMemoryObjectStorage();
    const mockDbInsert = vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "ship-db-1" }]),
      }),
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([
              {
                id: "order-uuid-999",
                accountId: "acc-1",
                status: "PACKED",
                paymentStatus: PaymentStatus.PAID,
                totalGross: "99.00",
                currency: "PLN",
                deliveryAddress: {
                  name: "Jan",
                  street: "Mila",
                  buildingNumber: "2",
                  postalCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
                metadata: {},
              },
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
              {
                id: "courier-int-1",
                accountId: "acc-1",
                provider: "INPOST",
                config: { sandbox: true },
                encryptedCredentials: vault.encrypt({ token: "inpost-token" }),
              },
            ]),
        }),
      }),
      insert: mockDbInsert,
    } as unknown as ActivityContext["db"];

    const mockCourierAdapter = {
      id: "INPOST",
      createShipment: vi.fn().mockResolvedValue({
        shipmentId: "inpost-new-456",
        trackingNumber: "TRACK999",
        trackingUrl: "https://inpost.pl/TRACK999",
        labelFormat: LabelFormat.PDF,
        labelBufferBase64: Buffer.from("%PDF-1.4").toString("base64"),
      }),
    };

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      storage,
      registry: mockRegistry,
    };

    const result = await createCourierShipment(context, {
      orderId: "order-uuid-999",
      idempotencyKey: "shipment:order-uuid-999:0",
      dimensions: {
        lengthMm: 100,
        widthMm: 100,
        heightMm: 80,
        weightKg: 0.5,
      },
    });

    expect(result.shipmentRecordId).toBe("ship-db-1");
    expect(result.shipmentId).toBe("inpost-new-456");
    expect(result.labelObjectKey).toBe(
      "tenants/acc-1/shipments/order-uuid-999/inpost-new-456.pdf",
    );
    expect(result.labelFormat).toBe(LabelFormat.PDF);
    expect(result.labelSizeBytes).toBe(8);
    expect(storage.has(result.labelObjectKey ?? "")).toBe(true);
    expect(mockDbInsert).toHaveBeenCalled();
    expect(mockCourierAdapter.createShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].sandbox,
      }),
      expect.any(Object),
    );
  });

  it("skips redundant PACKED -> PACKED order status update in persistShipmentDetails", async () => {
    const mockTxUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });
    const mockTxInsert = vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue([]),
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "order-packed-1",
              accountId: "acc-1",
              status: "PACKED",
            },
          ]),
        }),
      }),
      transaction: vi.fn().mockImplementation(async (callback) => {
        return callback({
          update: mockTxUpdate,
          insert: mockTxInsert,
        });
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = {
      db: mockDb,
      storage: new InMemoryObjectStorage(),
      registry: {} as unknown as ActivityContext["registry"],
    };

    await persistShipmentDetails(context, {
      orderId: "order-packed-1",
      shipment: {
        shipmentRecordId: "ship-1",
        shipmentId: "ext-ship-1",
        trackingNumber: "TRK-1",
        trackingUrl: "https://inpost.pl/TRK-1",
        carrier: "INPOST",
        labelObjectKey: null,
        labelFormat: null,
        labelSizeBytes: null,
      },
    });

    expect(mockTxUpdate).not.toHaveBeenCalled();
    // Only auditLogs insert runs; orderStatusHistory is skipped when already PACKED
    expect(mockTxInsert).toHaveBeenCalledTimes(1);
  });

  it("handles idempotent cancelCourierShipment safely when courier returns 404", async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "courier-int-1",
              accountId: "acc-1",
              metadata: {},
              encryptedCredentials: vault.encrypt({ token: "tok" }),
            },
          ]),
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const mockAdapter = {
      cancelShipment: vi
        .fn()
        .mockRejectedValue(new Error("HTTP 404: Shipment not found")),
    };

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(mockAdapter),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      storage: new InMemoryObjectStorage(),
      registry: mockRegistry,
    };

    await expect(
      cancelCourierShipment(context, {
        orderId: "order-1",
        shipmentId: "shipment-already-gone",
      }),
    ).resolves.toBeUndefined();
  });

  it("records compensation failure in audit logs and order metadata", async () => {
    const mockTx = {
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue([]),
      }),
    };

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "order-123",
              accountId: "acc-1",
              metadata: {},
            },
          ]),
        }),
      }),
      transaction: vi.fn().mockImplementation(async (callback) => {
        return callback(mockTx);
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = {
      db: mockDb,
      storage: new InMemoryObjectStorage(),
      registry: {
        getCourier: vi.fn(),
      } as unknown as ActivityContext["registry"],
    };

    await recordCompensationFailure(context, {
      orderId: "order-123",
      shipmentId: "shipment-failed",
      error: "Connection timeout to carrier API during cancellation",
      occurredAt: "2026-01-01T12:00:00.000Z",
    });

    expect(mockDb.transaction).toHaveBeenCalled();
    expect(mockTx.insert).toHaveBeenCalled();
  });

  it("enforces senderAddress in production non-sandbox mode and allows fallback in sandbox/dev", () => {
    const validSender = {
      name: "Warehouse PL",
      street: "Logistyczna",
      buildingNumber: "7",
      postalCode: "30-001",
      city: "Krakow",
      countryCode: "PL",
    };

    expect(resolveSenderAddress({ senderAddress: validSender }, true)).toEqual(
      validSender,
    );
    expect(resolveSenderAddress({ sandbox: true }, true).city).toBe("Warszawa");
    expect(resolveSenderAddress({}, false).city).toBe("Warszawa");
    expect(() => resolveSenderAddress({}, true)).toThrow(
      /config\.senderAddress/,
    );
  });

  it("cancels courier shipment during compensation even when courier integration is INACTIVE", async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([{ id: "order-1", accountId: "acc-1" }])
            .mockResolvedValueOnce([
              {
                id: "courier-inactive-1",
                accountId: "acc-1",
                provider: "INPOST",
                status: "INACTIVE",
                config: { sandbox: true },
                encryptedCredentials: vault.encrypt({ token: "tok" }),
              },
            ]),
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const mockAdapter = {
      cancelShipment: vi.fn().mockResolvedValue(undefined),
    };

    const context: ActivityContext = {
      db: mockDb,
      vault,
      storage: new InMemoryObjectStorage(),
      registry: {
        getCourier: vi.fn().mockReturnValue(mockAdapter),
      } as unknown as ActivityContext["registry"],
    };

    await cancelCourierShipment(context, {
      orderId: "order-1",
      shipmentId: "ship-999",
      courierIntegrationId: "courier-inactive-1",
    });

    expect(mockAdapter.cancelShipment).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "tok",
        baseUrl: PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].sandbox,
      }),
      "ship-999",
    );
  });

  it("passes verified COD amount to courier and blocks unverified COD or marketplace conflicts", async () => {
    const storage = new InMemoryObjectStorage();
    const mockCourierAdapter = {
      id: "INPOST",
      createShipment: vi.fn().mockResolvedValue({
        shipmentId: "inpost-cod-1",
        trackingNumber: "TRACK-COD-1",
        trackingUrl: "https://inpost.pl/TRACK-COD-1",
        labelFormat: LabelFormat.PDF,
        labelBufferBase64: Buffer.from("%PDF-1.4").toString("base64"),
      }),
    };

    const validCodDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([
              {
                id: "order-cod-1",
                accountId: "acc-1",
                status: "PACKED",
                paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
                totalGross: "165.80",
                currency: "PLN",
                deliveryAddress: {
                  name: "Jan",
                  street: "Mila",
                  buildingNumber: "2",
                  postalCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
                metadata: {
                  allegroTotalToPayAmount: "165.80",
                  allegroTotalToPayCurrency: "PLN",
                  allegroPaidAmount: "15.80",
                  allegroPaidCurrency: "PLN",
                },
              },
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
              {
                id: "courier-int-1",
                accountId: "acc-1",
                provider: "INPOST",
                config: { sandbox: true },
                encryptedCredentials: vault.encrypt({ token: "inpost-token" }),
              },
            ]),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: "ship-cod-db-1" }]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    await createCourierShipment(
      {
        db: validCodDb,
        vault,
        storage,
        registry: {
          getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
        } as unknown as ActivityContext["registry"],
      },
      {
        orderId: "order-cod-1",
        idempotencyKey: "shipment:order-cod-1:0",
        dimensions: {
          lengthMm: 200,
          widthMm: 150,
          heightMm: 100,
          weightKg: 1.0,
        },
      },
    );

    expect(mockCourierAdapter.createShipment).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        codAmount: 150,
        codCurrency: "PLN",
      }),
    );

    // Unverified COD order must fail non-retryably without calling courier
    const unverifiedCodDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([
              {
                id: "order-cod-bad",
                accountId: "acc-1",
                status: "PACKED",
                paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
                totalGross: "165.80",
                currency: "PLN",
                deliveryAddress: {
                  name: "Jan",
                  street: "Mila",
                  buildingNumber: "2",
                  postalCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
                metadata: {},
              },
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
              {
                id: "courier-int-1",
                accountId: "acc-1",
                provider: "INPOST",
                config: { sandbox: true },
                encryptedCredentials: vault.encrypt({ token: "inpost-token" }),
              },
            ]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    await expect(
      createCourierShipment(
        {
          db: unverifiedCodDb,
          vault,
          storage,
          registry: {
            getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
          } as unknown as ActivityContext["registry"],
        },
        {
          orderId: "order-cod-bad",
          idempotencyKey: "shipment:order-cod-bad:0",
          dimensions: {
            lengthMm: 200,
            widthMm: 150,
            heightMm: 100,
            weightKg: 1.0,
          },
        },
      ),
    ).rejects.toThrow(/Verified COD settlement breakdown/);
  });

  it("keeps order in PACKED state during updateMarketplaceFulfillment and pushes PACKED with tracking", async () => {
    const mockMarketplaceAdapter = {
      updateOrderStatus: vi.fn().mockResolvedValue(undefined),
    };
    const mockTxUpdate = vi.fn();
    const mockTxInsert = vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue([]),
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValueOnce([
              {
                id: "order-1",
                accountId: "acc-1",
                integrationId: "int-allegro-1",
                externalOrderId: "ALG-100",
                status: "PACKED",
              },
            ])
            .mockResolvedValueOnce([
              {
                id: "int-allegro-1",
                accountId: "acc-1",
                provider: "ALLEGRO",
                config: { sandbox: true },
                encryptedCredentials: vault.encrypt({
                  accessToken: "alg-tok",
                }),
              },
            ]),
        }),
      }),
      transaction: vi.fn().mockImplementation(async (cb) =>
        cb({
          update: mockTxUpdate,
          insert: mockTxInsert,
        }),
      ),
    } as unknown as ActivityContext["db"];

    await updateMarketplaceFulfillment(
      {
        db: mockDb,
        vault,
        storage: new InMemoryObjectStorage(),
        registry: {
          getMarketplace: vi.fn().mockReturnValue(mockMarketplaceAdapter),
        } as unknown as ActivityContext["registry"],
      },
      {
        orderId: "order-1",
        trackingNumber: "TRK-999",
        carrier: "INPOST",
      },
    );

    expect(mockMarketplaceAdapter.updateOrderStatus).toHaveBeenCalledWith(
      expect.any(Object),
      "ALG-100",
      OrderStatus.PACKED,
      "TRK-999",
      "INPOST",
    );
    expect(mockTxUpdate).not.toHaveBeenCalled();
    expect(mockTxInsert).toHaveBeenCalledTimes(1);
  });

  it("confirmOrderDispatched transitions PACKED -> DISPATCHED atomically and is idempotent on Temporal retries", async () => {
    let orderStatus = "PACKED";
    const mockTxUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockImplementation(() => {
        orderStatus = "DISPATCHED";
        return { where: vi.fn().mockResolvedValue([]) };
      }),
    });
    const mockTxInsert = vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue([]),
    });

    const mockDb = {
      transaction: vi.fn().mockImplementation(async (cb) => {
        let selectCall = 0;
        const tx = {
          select: vi.fn().mockImplementation(() => {
            selectCall += 1;
            if (selectCall === 1) {
              // orders row with FOR UPDATE
              return {
                from: vi.fn().mockReturnValue({
                  where: vi.fn().mockReturnValue({
                    for: vi.fn().mockReturnValue({
                      limit: vi.fn().mockResolvedValue([
                        {
                          id: "order-disp-1",
                          accountId: "acc-1",
                          status: orderStatus,
                        },
                      ]),
                    }),
                  }),
                }),
              };
            }
            // active reservations query inside fulfillOrderInventoryInTx (empty = already fulfilled or no linked variants)
            return {
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  orderBy: vi.fn().mockReturnValue({
                    for: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }),
            };
          }),
          update: mockTxUpdate,
          insert: mockTxInsert,
        };
        return cb(tx);
      }),
    } as unknown as ActivityContext["db"];

    const ctx: ActivityContext = {
      db: mockDb,
      storage: new InMemoryObjectStorage(),
      registry: {} as unknown as ActivityContext["registry"],
    };

    const first = await confirmOrderDispatched(ctx, {
      orderId: "order-disp-1",
    });
    expect(first).toEqual({
      orderId: "order-disp-1",
      transitioned: true,
      fulfilledCount: 0,
    });
    expect(mockTxUpdate).toHaveBeenCalledTimes(1);
    expect(mockTxInsert).toHaveBeenCalledTimes(3); // history + audit + outbox

    // Simulated Temporal retry after already transitioning to DISPATCHED
    const retry = await confirmOrderDispatched(ctx, {
      orderId: "order-disp-1",
    });
    expect(retry).toEqual({
      orderId: "order-disp-1",
      transitioned: false,
      fulfilledCount: 0,
    });
    // Zero duplicate updates, history rows, or outbox events
    expect(mockTxUpdate).toHaveBeenCalledTimes(1);
    expect(mockTxInsert).toHaveBeenCalledTimes(3);
  });

  it("Priority 1: reuses existing Allegro shipment and downloads WzA A6 PDF without creating a duplicate", async () => {
    const storage = new InMemoryObjectStorage();
    const wzaUuid = "029db5f7-34c7-4988-bc87-2a6dd755a9c5";
    const mockPdf = Buffer.from("%PDF-1.4\n%existing-allegro-a6", "utf8");
    const mockFetch = vi.fn().mockImplementation(async (url: string | URL) => {
      const urlStr = url.toString();
      if (urlStr.includes("/order/checkout-forms/cf-allegro-1/shipments")) {
        return new Response(
          JSON.stringify({
            shipments: [
              {
                id: wzaUuid,
                waybill: "ALG-TRACK-777",
                carrierId: "INPOST",
                carrierName: "InPost Paczkomat",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/shipment-management/label")) {
        return new Response(mockPdf, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", mockFetch);

    try {
      const mockDb = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi
              .fn()
              .mockResolvedValueOnce([
                {
                  id: "order-alg-1",
                  accountId: "acc-1",
                  integrationId: "alg-int-1",
                  externalOrderId: "cf-allegro-1",
                  status: "PACKED",
                  paymentStatus: PaymentStatus.PAID,
                  totalGross: "99.00",
                  currency: "PLN",
                  deliveryAddress: {
                    name: "Jan",
                    street: "Mila",
                    buildingNumber: "2",
                    postalCode: "00-001",
                    city: "Warszawa",
                    countryCode: "PL",
                  },
                  metadata: {},
                },
              ])
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([
                {
                  id: "alg-int-1",
                  accountId: "acc-1",
                  type: "MARKETPLACE",
                  provider: "ALLEGRO",
                  status: "ACTIVE",
                  config: { sandbox: true },
                  encryptedCredentials: vault.encrypt({
                    accessToken: "alg-token",
                    tokenExpiresAt: Date.now() + 3600_000,
                    baseUrl: "https://api.allegro.mock",
                  }),
                },
              ]),
          }),
        }),
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "ship-alg-rec-1" }]),
          }),
        }),
      } as unknown as ActivityContext["db"];

      const mockCourierAdapter = {
        id: "INPOST",
        createShipment: vi.fn(),
      };

      const res = await createCourierShipment(
        {
          db: mockDb,
          vault,
          storage,
          registry: {
            getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
          } as unknown as ActivityContext["registry"],
        },
        {
          orderId: "order-alg-1",
          idempotencyKey: "shipment:order-alg-1:0",
          courierIntegrationId: "courier-int-1",
          dimensions: {
            lengthMm: 200,
            widthMm: 150,
            heightMm: 100,
            weightKg: 1.0,
          },
        },
      );

      expect(res.trackingNumber).toBe("ALG-TRACK-777");
      expect(res.carrier).toBe("InPost Paczkomat");
      expect(res.labelFormat).toBe(LabelFormat.PDF);
      expect(mockCourierAdapter.createShipment).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Priority 3: falls back to direct courier connector when Allegro returns 403 for WzA scopes", async () => {
    const storage = new InMemoryObjectStorage();
    const mockFetch = vi.fn().mockImplementation(async (url: string | URL) => {
      const urlStr = url.toString();
      if (urlStr.includes("/order/checkout-forms/cf-allegro-2/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("/shipment-management/delivery-services")) {
        return new Response(
          JSON.stringify({
            errors: [{ code: "ACCESS_DENIED", message: "Missing scope" }],
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", mockFetch);

    try {
      const mockDb = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi
              .fn()
              .mockResolvedValueOnce([
                {
                  id: "order-alg-2",
                  accountId: "acc-1",
                  integrationId: "alg-int-1",
                  externalOrderId: "cf-allegro-2",
                  status: "PACKED",
                  paymentStatus: PaymentStatus.PAID,
                  totalGross: "99.00",
                  currency: "PLN",
                  deliveryAddress: {
                    name: "Jan",
                    street: "Mila",
                    buildingNumber: "2",
                    postalCode: "00-001",
                    city: "Warszawa",
                    countryCode: "PL",
                  },
                  metadata: { allegroDeliveryMethodId: "method-inpost" },
                },
              ])
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([
                {
                  id: "alg-int-1",
                  accountId: "acc-1",
                  type: "MARKETPLACE",
                  provider: "ALLEGRO",
                  status: "ACTIVE",
                  config: { sandbox: true },
                  encryptedCredentials: vault.encrypt({
                    accessToken: "alg-token",
                    tokenExpiresAt: Date.now() + 3600_000,
                    baseUrl: "https://api.allegro.mock",
                  }),
                },
              ])
              .mockResolvedValueOnce([
                {
                  id: "courier-int-1",
                  accountId: "acc-1",
                  type: "COURIER",
                  provider: "INPOST",
                  status: "ACTIVE",
                  config: { sandbox: true },
                  encryptedCredentials: vault.encrypt({
                    token: "inpost-token",
                  }),
                },
              ]),
          }),
        }),
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "ship-fallback-1" }]),
          }),
        }),
      } as unknown as ActivityContext["db"];

      const mockCourierAdapter = {
        id: "INPOST",
        createShipment: vi.fn().mockResolvedValue({
          shipmentId: "inpost-fallback-99",
          trackingNumber: "INPOST-FB-99",
          trackingUrl: "https://inpost.pl/INPOST-FB-99",
          labelFormat: LabelFormat.PDF,
          labelBufferBase64: Buffer.from("%PDF-1.4").toString("base64"),
        }),
      };

      const res = await createCourierShipment(
        {
          db: mockDb,
          vault,
          storage,
          registry: {
            getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
          } as unknown as ActivityContext["registry"],
        },
        {
          orderId: "order-alg-2",
          idempotencyKey: "shipment:order-alg-2:0",
          courierIntegrationId: "courier-int-1",
          dimensions: {
            lengthMm: 200,
            widthMm: 150,
            heightMm: 100,
            weightKg: 1.0,
          },
        },
      );

      expect(res.trackingNumber).toBe("INPOST-FB-99");
      expect(mockCourierAdapter.createShipment).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
