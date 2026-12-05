import { describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@openbase/authorization";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { CredentialVault } from "@openbase/security";
import { InMemoryObjectStorage } from "@openbase/storage";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../../src/lib/errors/domain-errors";
import { createDrizzleShipmentsService } from "../../src/services/shipments.service";

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440000",
  actorId: "picker-1",
  actorType: "user",
  role: "warehouse_picker",
  scopes: ["orders:read", "orders:write", "shipments:read", "shipments:create"],
};

const ORDER_ID = "550e8400-e29b-41d4-a716-446655440020";
const COURIER_ID = "550e8400-e29b-41d4-a716-446655440030";
const VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

function createMockDispatchDb(options: {
  order: Record<string, unknown>;
  existingActiveShipment?: Record<string, unknown>[];
  inFlightOutbox?: Record<string, unknown>[];
  courier?: Record<string, unknown>[];
}) {
  let selectStep = 0;
  const insertedPayloads: unknown[] = [];

  const tx = {
    select: vi.fn().mockImplementation(() => {
      selectStep += 1;
      if (selectStep === 1) {
        // existingOutbox by dedupKey
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        };
      }
      if (selectStep === 2) {
        // orders row with FOR UPDATE
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              for: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([options.order]),
              }),
            }),
          }),
        };
      }
      if (selectStep === 3) {
        // existingActiveShipment
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi
                .fn()
                .mockResolvedValue(options.existingActiveShipment ?? []),
            }),
          }),
        };
      }
      if (selectStep === 4) {
        // inFlightOutbox
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(options.inFlightOutbox ?? []),
            }),
          }),
        };
      }
      // courier integration
      return {
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue(
              options.courier ?? [
                {
                  id: COURIER_ID,
                  type: "COURIER",
                  provider: "INPOST",
                  status: "ACTIVE",
                },
              ],
            ),
          }),
        }),
      };
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockImplementation((val: unknown) => {
        insertedPayloads.push(val);
        return {
          returning: vi
            .fn()
            .mockResolvedValue([
              { id: "550e8400-e29b-41d4-a716-446655440099" },
            ]),
        };
      }),
    }),
  };

  const mockDb = {
    transaction: vi
      .fn()
      .mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) =>
        cb(tx),
      ),
  };

  return { mockDb, insertedPayloads };
}

describe("createDrizzleShipmentsService Stage 1 safety guards", () => {
  it("blocks COD shipment creation with 422 when COD settlement breakdown is missing", async () => {
    const { mockDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        totalGross: "149.90",
        currency: "PLN",
        metadata: {},
      },
    });
    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    await expect(
      service.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-cod-unverified",
      ),
    ).rejects.toThrow(UnprocessableEntityError);
  });

  it("enqueues verified COD amount (subtracting partial payments) into workflow args", async () => {
    const { mockDb, insertedPayloads } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        totalGross: "165.80",
        currency: "PLN",
        metadata: {
          allegroTotalToPayAmount: "165.80",
          allegroTotalToPayCurrency: "PLN",
          allegroPaidAmount: "15.80",
          allegroPaidCurrency: "PLN",
        },
      },
    });
    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    const res = await service.dispatchShipment(
      AUTH,
      {
        orderId: ORDER_ID,
        courierIntegrationId: COURIER_ID,
        package: { weight: 1.2 },
      },
      "idem-cod-valid",
    );

    expect(res.status).toBe("PENDING");
    expect(insertedPayloads).toHaveLength(1);
    const outboxRow = insertedPayloads[0] as {
      payload: { args: Array<{ codAmount?: number; codCurrency?: string }> };
    };
    expect(outboxRow.payload.args[0]?.codAmount).toBe(150);
    expect(outboxRow.payload.args[0]?.codCurrency).toBe("PLN");
  });

  it("rejects shipment creation with 409 Conflict when marketplace cancellation conflict exists", async () => {
    const { mockDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.PAID,
        totalGross: "99.00",
        currency: "PLN",
        metadata: {
          marketplaceConflict: {
            type: "MARKETPLACE_CANCELLATION_CONFLICT",
            existingStatus: "PACKED",
            incomingStatus: "CANCELLED",
            detectedAt: "2026-12-05T10:00:00.000Z",
          },
        },
      },
    });
    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    await expect(
      service.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-conflict",
      ),
    ).rejects.toThrow(ConflictError);
  });

  it("rejects duplicate shipment creation with 409 when an active shipment or in-flight outbox request already exists", async () => {
    const { mockDb: activeShipDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.PAID,
        totalGross: "99.00",
        currency: "PLN",
        metadata: {},
      },
      existingActiveShipment: [{ id: "ship-1", trackingNumber: "TRK-1" }],
    });
    const service1 = createDrizzleShipmentsService(
      activeShipDb as unknown as DbClient,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    await expect(
      service1.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-dup-1",
      ),
    ).rejects.toThrow(ConflictError);

    const { mockDb: inFlightDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.PAID,
        totalGross: "99.00",
        currency: "PLN",
        metadata: {},
      },
      inFlightOutbox: [{ id: "outbox-1" }],
    });
    const service2 = createDrizzleShipmentsService(
      inFlightDb as unknown as DbClient,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    await expect(
      service2.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-dup-2",
      ),
    ).rejects.toThrow(ConflictError);
  });
});
