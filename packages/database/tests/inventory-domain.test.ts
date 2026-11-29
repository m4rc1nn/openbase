import { describe, expect, it } from "vitest";
import {
  allocateQuantityAcrossWarehouses,
  hashStockAdjustmentRequest,
} from "../src/inventory/domain";
import { InventoryMovementType } from "@openbase/contracts";

describe("Inventory Domain Pure Helpers", () => {
  it("allocates from default warehouse first, then other active warehouses deterministically", () => {
    const result = allocateQuantityAcrossWarehouses(
      [
        {
          warehouseId: "wh-sec",
          code: "SEC",
          isDefault: false,
          onHand: 10,
          reserved: 0,
          safetyStock: 0,
        },
        {
          warehouseId: "wh-main",
          code: "MAIN",
          isDefault: true,
          onHand: 5,
          reserved: 2,
          safetyStock: 0,
        },
      ],
      5,
    );

    expect(result.totalShortage).toBe(0);
    expect(result.splits).toEqual([
      { warehouseId: "wh-main", quantity: 3, shortageQuantity: 0 },
      { warehouseId: "wh-sec", quantity: 2, shortageQuantity: 0 },
    ]);
  });

  it("respects safetyStock and records remaining shortage on default warehouse", () => {
    const result = allocateQuantityAcrossWarehouses(
      [
        {
          warehouseId: "wh-main",
          code: "MAIN",
          isDefault: true,
          onHand: 4,
          reserved: 1,
          safetyStock: 1,
        },
        {
          warehouseId: "wh-b",
          code: "B",
          isDefault: false,
          onHand: 2,
          reserved: 0,
          safetyStock: 0,
        },
      ],
      7,
    );

    expect(result.totalShortage).toBe(3);
    expect(result.splits).toEqual([
      { warehouseId: "wh-main", quantity: 5, shortageQuantity: 3 },
      { warehouseId: "wh-b", quantity: 2, shortageQuantity: 0 },
    ]);
  });

  it("produces deterministic request hashes for idempotency checks", () => {
    const h1 = hashStockAdjustmentRequest({
      mode: "DELTA",
      warehouseId: "01900000-0000-7000-8000-000000000001",
      variantId: "01900000-0000-7000-8000-000000000002",
      movementType: InventoryMovementType.RECEIPT,
      delta: 10,
      reason: "Initial stock",
    });
    const h2 = hashStockAdjustmentRequest({
      mode: "DELTA",
      warehouseId: "01900000-0000-7000-8000-000000000001",
      variantId: "01900000-0000-7000-8000-000000000002",
      movementType: InventoryMovementType.RECEIPT,
      delta: 12,
      reason: "Initial stock",
    });
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h2);
  });
});
