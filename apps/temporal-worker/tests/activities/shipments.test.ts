import { describe, it, expect, vi } from "vitest";
import {
  createCourierShipment,
  cancelCourierShipment,
  recordCompensationFailure,
} from "../../src/activities/shipments";
import type { ActivityContext } from "../../src/activities/context";
import { CredentialVault } from "@openbase/security";
import { InMemoryObjectStorage } from "@openbase/storage";
import { LabelFormat } from "@openbase/contracts";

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
            .mockResolvedValueOnce([
              {
                id: "courier-int-1",
                accountId: "acc-1",
                config: {},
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
            .mockResolvedValueOnce([
              {
                id: "courier-int-1",
                accountId: "acc-1",
                config: {},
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
});
