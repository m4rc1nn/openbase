import { describe, it, expect } from "vitest";
import { OrderStatus } from "@openbase/contracts";
import {
  assertValidOrderTransition,
  canTransitionOrderStatus,
} from "../../src/lib/orders/status-machine";
import {
  decodeOrdersCursor,
  encodeOrdersCursor,
} from "../../src/services/orders.service";

describe("Order status state machine", () => {
  it("allows valid transitions according to the restricted matrix", () => {
    expect(canTransitionOrderStatus(OrderStatus.NEW, OrderStatus.PAID)).toBe(
      true,
    );
    expect(
      canTransitionOrderStatus(OrderStatus.NEW, OrderStatus.CANCELLED),
    ).toBe(true);
    expect(canTransitionOrderStatus(OrderStatus.PAID, OrderStatus.PACKED)).toBe(
      true,
    );
    expect(
      canTransitionOrderStatus(OrderStatus.PAID, OrderStatus.CANCELLED),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.PACKED, OrderStatus.DISPATCHED),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.PACKED, OrderStatus.CANCELLED),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.DISPATCHED, OrderStatus.RETURNED),
    ).toBe(true);
  });

  it("rejects skipped stages, backward transitions, and terminal state exits", () => {
    expect(canTransitionOrderStatus(OrderStatus.NEW, OrderStatus.PACKED)).toBe(
      false,
    );
    expect(
      canTransitionOrderStatus(OrderStatus.PAID, OrderStatus.RETURNED),
    ).toBe(false);
    expect(
      canTransitionOrderStatus(OrderStatus.CANCELLED, OrderStatus.NEW),
    ).toBe(false);
    expect(
      canTransitionOrderStatus(OrderStatus.RETURNED, OrderStatus.DISPATCHED),
    ).toBe(false);

    expect(() =>
      assertValidOrderTransition(OrderStatus.NEW, OrderStatus.PACKED),
    ).toThrow("Cannot transition order from 'NEW' to 'PACKED'");
  });

  it("encodes, decodes, and validates cursor pagination tokens", () => {
    const now = new Date("2026-11-26T12:00:00.000Z");
    const id = "550e8400-e29b-41d4-a716-446655440000";
    const encoded = encodeOrdersCursor(now, id);

    expect(decodeOrdersCursor(encoded)).toEqual({ createdAt: now, id });
    expect(() => decodeOrdersCursor("not-valid-base64-json")).toThrow(
      "Invalid pagination cursor",
    );
    expect(() =>
      decodeOrdersCursor(
        Buffer.from(JSON.stringify({ createdAt: "bad", id }), "utf8").toString(
          "base64url",
        ),
      ),
    ).toThrow("Invalid pagination cursor");
  });
});
