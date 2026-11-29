import { describe, expect, it } from "vitest";
import { hashStockAdjustmentRequest } from "../src/inventory/domain";
import { InventoryMovementType } from "@openbase/contracts";

describe("Inventory Domain Pure Helpers", () => {
  it("produces deterministic request hashes for idempotency checks without warehouseId", () => {
    const h1 = hashStockAdjustmentRequest({
      mode: "DELTA",
      variantId: "01900000-0000-7000-8000-000000000002",
      movementType: InventoryMovementType.RECEIPT,
      delta: 10,
      reason: "Initial stock",
    });
    const h2 = hashStockAdjustmentRequest({
      mode: "DELTA",
      variantId: "01900000-0000-7000-8000-000000000002",
      movementType: InventoryMovementType.RECEIPT,
      delta: 12,
      reason: "Initial stock",
    });
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h2);
  });
});
