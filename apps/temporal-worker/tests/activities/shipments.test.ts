import { describe, it, expect, vi } from "vitest";
import {
  createCourierShipment,
  persistShipmentDetails,
  cancelCourierShipment,
  recordCompensationFailure,
} from "../../src/activities/shipments.js";
import type { ActivityContext } from "../../src/activities/context.js";
import { CredentialVault } from "@openbase/integrations-core";
import { LabelFormat } from "@openbase/contracts";

describe("shipments activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("returns existing shipment when idempotencyKey is already recorded in metadata", async () => {
    const existingShipment = {
      shipmentId: "shipment-existing-123",
      trackingNumber: "TRACK123",
      trackingUrl: "https://tracking/TRACK123",
      carrier: "INPOST",
      labelFormat: LabelFormat.PDF,
      labelBufferBase64: "base64data",
    };

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "order-123",
              metadata: {
                shipments: {
                  "shipment:order-123:0": existingShipment,
                },
              },
            },
          ]),
        }),
      }),
    } as unknown as ActivityContext["db"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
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

    expect(result).toEqual(existingShipment);
  });

  it("creates shipment and saves it into order metadata immediately", async () => {
    const mockDbUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => {
            // first call is order, second is courier integration
            return Promise.resolve([
              {
                id: "order-uuid-999",
                deliveryAddress: {
                  name: "Jan",
                  street: "Mila",
                  buildingNumber: "2",
                  postalCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
                metadata: {},
                encryptedCredentials: vault.encrypt({ token: "inpost-token" }),
              },
            ]);
          }),
        }),
      }),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockCourierAdapter = {
      id: "INPOST",
      createShipment: vi.fn().mockResolvedValue({
        shipmentId: "inpost-new-456",
        trackingNumber: "TRACK999",
        trackingUrl: "https://inpost.pl/TRACK999",
        labelFormat: LabelFormat.PDF,
        labelBufferBase64: "test-pdf",
      }),
    };

    const mockRegistry = {
      getCourier: vi.fn().mockReturnValue(mockCourierAdapter),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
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

    expect(result.shipmentId).toBe("inpost-new-456");
    expect(result.trackingNumber).toBe("TRACK999");
    expect(mockDbUpdate).toHaveBeenCalled();
  });

  it("handles idempotent cancelCourierShipment safely when courier returns 404", async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "courier-int-1",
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
      registry: mockRegistry,
    };

    // Should not throw because 404 is idempotently treated as success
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
