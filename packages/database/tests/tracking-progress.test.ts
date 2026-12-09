import { describe, expect, it, vi } from "vitest";
import { OrderStatus } from "@openbase/contracts";
import type { DbExecutor } from "../src/inventory/domain";
import { orderStatusHistory } from "../src/schema/order-status-history";
import { persistShipmentTrackingProgressInTx } from "../src/shipments/tracking-progress";

function createMockTrackingTx(options: {
  orderStatus: OrderStatus;
  activeShipmentsAfterUpdate?: Array<{ id: string; status: string }>;
}) {
  const insertedHistory: unknown[] = [];
  const insertedAudit: unknown[] = [];
  const updatedOrders: unknown[] = [];

  let selectCall = 0;
  const tx = {
    select: vi.fn().mockImplementation(() => {
      selectCall += 1;
      if (selectCall === 1) {
        // Locked parent order
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              for: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValue([
                    { id: "ord-1", status: options.orderStatus },
                  ]),
              }),
            }),
          }),
        };
      }
      if (selectCall === 2) {
        // Active reservations query inside fulfillOrderInventoryInTx (empty = already fulfilled or no linked variants)
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                for: vi.fn().mockResolvedValue([]),
              }),
            }),
          }),
        };
      }
      // Active shipments query for allDelivered check
      return {
        from: vi.fn().mockReturnValue({
          where: vi
            .fn()
            .mockResolvedValue(options.activeShipmentsAfterUpdate ?? []),
        }),
      };
    }),
    update: vi.fn().mockImplementation(() => ({
      set: vi.fn().mockImplementation((vals: unknown) => {
        updatedOrders.push(vals);
        return {
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "rec-1" }]),
          }),
        };
      }),
    })),
    insert: vi.fn().mockImplementation((table: unknown) => ({
      values: vi.fn().mockImplementation((vals: unknown) => {
        if (table === orderStatusHistory) {
          insertedHistory.push(vals);
        } else {
          insertedAudit.push(vals);
        }
        return Promise.resolve([]);
      }),
    })),
  };

  return {
    tx: tx as unknown as DbExecutor,
    insertedHistory,
    insertedAudit,
    updatedOrders,
  };
}

describe("persistShipmentTrackingProgressInTx", () => {
  it("automatically transitions PACKED order to DISPATCHED when carrier reports IN_TRANSIT", async () => {
    const { tx, insertedHistory, insertedAudit, updatedOrders } =
      createMockTrackingTx({
        orderStatus: OrderStatus.PACKED,
      });

    const result = await persistShipmentTrackingProgressInTx(tx, {
      accountId: "acc-1",
      shipmentId: "ship-1",
      orderId: "ord-1",
      currentShipmentStatus: "CREATED",
      trackingCode: "IN_TRANSIT",
      isDelivered: false,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
    });

    expect(result).toEqual({
      nextShipmentStatus: "IN_TRANSIT",
      shipmentUpdated: true,
      orderDispatched: true,
      orderDelivered: false,
    });
    expect(updatedOrders).toHaveLength(2);
    expect(updatedOrders[0]).toEqual(
      expect.objectContaining({ status: "IN_TRANSIT" }),
    );
    expect(updatedOrders[1]).toEqual(
      expect.objectContaining({ status: OrderStatus.DISPATCHED }),
    );
    expect(insertedHistory).toHaveLength(1);
    expect(insertedAudit).toHaveLength(1);
  });

  it("transitions PACKED order through DISPATCHED to DELIVERED when carrier reports DELIVERED", async () => {
    const { tx, insertedHistory, insertedAudit, updatedOrders } =
      createMockTrackingTx({
        orderStatus: OrderStatus.PACKED,
        activeShipmentsAfterUpdate: [{ id: "ship-1", status: "DELIVERED" }],
      });

    const result = await persistShipmentTrackingProgressInTx(tx, {
      accountId: "acc-1",
      shipmentId: "ship-1",
      orderId: "ord-1",
      currentShipmentStatus: "CREATED",
      trackingCode: "DELIVERED",
      isDelivered: true,
      actorId: "temporal-worker",
      actorType: "WORKFLOW",
    });

    expect(result).toEqual({
      nextShipmentStatus: "DELIVERED",
      shipmentUpdated: true,
      orderDispatched: true,
      orderDelivered: true,
    });
    expect(updatedOrders).toHaveLength(3);
    expect(insertedHistory).toHaveLength(2);
    expect(insertedAudit).toHaveLength(2);
  });
});
