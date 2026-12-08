import { describe, expect, it } from "vitest";
import {
  MAX_BATCH_ORDER_STATUS_UPDATE,
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  canTransitionOrderStatus,
  getAllowedBatchOrderTransitions,
} from "../src/index";

describe("Shared order status state machine", () => {
  it("exports the maximum batch update limit", () => {
    expect(MAX_BATCH_ORDER_STATUS_UPDATE).toBe(100);
  });

  it("validates single-order transitions against the restricted matrix", () => {
    expect(ORDER_STATUS_TRANSITIONS[OrderStatus.NEW]).toEqual([
      OrderStatus.PAID,
      OrderStatus.CANCELLED,
    ]);
    expect(canTransitionOrderStatus(OrderStatus.NEW, OrderStatus.PAID)).toBe(
      true,
    );
    expect(canTransitionOrderStatus(OrderStatus.NEW, OrderStatus.PACKED)).toBe(
      false,
    );
    expect(
      canTransitionOrderStatus(OrderStatus.PAID, OrderStatus.RETURNED),
    ).toBe(false);
    expect(
      canTransitionOrderStatus(OrderStatus.DISPATCHED, OrderStatus.DELIVERED),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.DELIVERED, OrderStatus.RETURNED),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.PACKED, OrderStatus.DELIVERED),
    ).toBe(false);
    expect(
      canTransitionOrderStatus(OrderStatus.DISPATCHED, OrderStatus.RETURNED),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.CANCELLED, OrderStatus.NEW),
    ).toBe(false);
  });

  it("computes batch transition intersections accurately", () => {
    // Empty selection returns no allowed transitions.
    expect(getAllowedBatchOrderTransitions([])).toEqual([]);

    // Single selected status.
    expect(getAllowedBatchOrderTransitions([OrderStatus.NEW])).toEqual([
      OrderStatus.PAID,
      OrderStatus.CANCELLED,
    ]);

    // Duplicate statuses.
    expect(
      getAllowedBatchOrderTransitions([OrderStatus.NEW, OrderStatus.NEW]),
    ).toEqual([OrderStatus.PAID, OrderStatus.CANCELLED]);

    // Mixed statuses with common transitions.
    expect(
      getAllowedBatchOrderTransitions([
        OrderStatus.DISPATCHED,
        OrderStatus.DELIVERED,
      ]),
    ).toEqual([OrderStatus.RETURNED]);
    expect(
      getAllowedBatchOrderTransitions([OrderStatus.NEW, OrderStatus.PAID]),
    ).toEqual([OrderStatus.CANCELLED]);
    expect(
      getAllowedBatchOrderTransitions([OrderStatus.PAID, OrderStatus.PACKED]),
    ).toEqual([OrderStatus.CANCELLED]);

    // Mixed statuses without common transitions.
    expect(
      getAllowedBatchOrderTransitions([
        OrderStatus.NEW,
        OrderStatus.DISPATCHED,
      ]),
    ).toEqual([]);

    // Terminal statuses.
    expect(
      getAllowedBatchOrderTransitions([
        OrderStatus.CANCELLED,
        OrderStatus.RETURNED,
      ]),
    ).toEqual([]);
    expect(
      getAllowedBatchOrderTransitions([OrderStatus.NEW, OrderStatus.CANCELLED]),
    ).toEqual([]);
  });
});
