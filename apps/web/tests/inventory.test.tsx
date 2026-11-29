import {
  InventoryMovementType,
  InventoryReferenceType,
  type InventoryLevel,
  type InventoryMovement,
} from "@openbase/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildInventoryUrl,
  countActiveInventoryFilters,
  parseInventorySearchParams,
} from "@/features/inventory/filters";
import { InventoryLevelsTable } from "@/features/inventory/inventory-levels-table";
import { InventoryMovementsTable } from "@/features/inventory/inventory-movements-table";
import { InventoryToolbar } from "@/features/inventory/inventory-toolbar";
import { createTestWrapper } from "./test-utils";

function makeLevel(overrides: Partial<InventoryLevel> = {}): InventoryLevel {
  return {
    id: "lvl-1",
    accountId: "acc-1",
    warehouseId: "wh-1",
    warehouseCode: "MAIN",
    warehouseName: "Main Warehouse",
    warehouseIsDefault: true,
    warehouseIsActive: true,
    variantId: "var-1",
    productId: "prod-1",
    productName: "Apple iPhone 17 Pro",
    variantName: "256GB Silver",
    sku: "SKU-IP17",
    ean: "5901234567890",
    onHand: 4,
    reserved: 6,
    unreserved: -2,
    safetyStock: 1,
    sellable: 0,
    stockVersion: 3,
    aggregateRevision: 4,
    updatedAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  };
}

function makeMovement(
  overrides: Partial<InventoryMovement> = {},
): InventoryMovement {
  return {
    id: "mov-1",
    accountId: "acc-1",
    warehouseId: "wh-1",
    warehouseCode: "MAIN",
    variantId: "var-1",
    productId: "prod-1",
    productName: "Apple iPhone 17 Pro",
    sku: "SKU-IP17",
    type: InventoryMovementType.RESERVATION,
    deltaOnHand: 0,
    deltaReserved: 2,
    resultingOnHand: 4,
    resultingReserved: 6,
    resultingStockVersion: 3,
    resultingAggregateRevision: 4,
    reason: "Order reservation",
    referenceType: InventoryReferenceType.ORDER,
    referenceId: "ord-12345678-9999",
    actorId: "system",
    actorType: "system",
    createdAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  };
}

describe("Inventory URL filters", () => {
  it("parses legacy ?sku= deep-links, shortage filters, and movement tabs", () => {
    const params = new URLSearchParams(
      "tab=movements&warehouseId=wh-1&sku=SKU-IP17&hasShortage=true&movementType=RESERVATION",
    );
    const parsed = parseInventorySearchParams(params);
    expect(parsed).toEqual({
      tab: "movements",
      warehouseId: "wh-1",
      search: "SKU-IP17",
      hasShortage: true,
      movementType: InventoryMovementType.RESERVATION,
    });
    expect(countActiveInventoryFilters(parsed)).toBe(4);

    const next = buildInventoryUrl("/inventory", params, {
      tab: "levels",
      search: "NEW-SKU",
    });
    expect(next).toBe(
      "/inventory?warehouseId=wh-1&hasShortage=true&movementType=RESERVATION&search=NEW-SKU",
    );
  });
});

describe("InventoryToolbar", () => {
  it("switches tabs and triggers shortage filter & warehouse drawer", () => {
    const onFilterChange = vi.fn();
    const onOpenWarehouses = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <InventoryToolbar
        filters={{ tab: "levels" }}
        warehouses={[]}
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
        onOpenWarehouses={onOpenWarehouses}
      />,
      { wrapper },
    );

    fireEvent.click(screen.getByRole("button", { name: "Shortage (< 0)" }));
    expect(onFilterChange).toHaveBeenCalledWith({ hasShortage: true }, "push");

    fireEvent.click(screen.getByRole("button", { name: "Movement Ledger" }));
    expect(onFilterChange).toHaveBeenCalledWith({ tab: "movements" }, "push");

    fireEvent.click(screen.getByRole("button", { name: "Warehouses" }));
    expect(onOpenWarehouses).toHaveBeenCalledTimes(1);
  });
});

describe("InventoryLevelsTable and InventoryMovementsTable", () => {
  it("renders stacked SKU/EAN, shortage indicator, and Operations menu cross-links", () => {
    const onAdjustStock = vi.fn();
    const onViewMovementHistory = vi.fn();
    const onViewWarehouse = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    const lvl = makeLevel();

    render(
      <InventoryLevelsTable
        levels={[lvl]}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onAdjustStock={onAdjustStock}
        onViewMovementHistory={onViewMovementHistory}
        onViewWarehouse={onViewWarehouse}
      />,
      { wrapper },
    );

    expect(screen.getByText(/SKU: SKU-IP17/)).toBeDefined();
    expect(screen.getByText(/EAN: 5901234567890/)).toBeDefined();
    expect(screen.getByText("-2")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Operations for SKU-IP17 (MAIN)",
      }),
    );

    expect(
      screen
        .getByRole("menuitem", { name: "View related product" })
        .getAttribute("href"),
    ).toBe("/products?productId=prod-1");

    fireEvent.click(screen.getByText("View movement history"));
    expect(onViewMovementHistory).toHaveBeenCalledWith(lvl);
  });

  it("renders product and order cross-links in InventoryMovementsTable", () => {
    const wrapper = createTestWrapper({ locale: "en" });
    render(
      <InventoryMovementsTable
        movements={[makeMovement()]}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
      />,
      { wrapper },
    );

    expect(
      screen
        .getByRole("link", { name: "Apple iPhone 17 Pro" })
        .getAttribute("href"),
    ).toBe("/products?productId=prod-1");
    expect(
      screen
        .getByRole("link", { name: "Order #ord-1234" })
        .getAttribute("href"),
    ).toBe("/orders?orderId=ord-12345678-9999");
  });
});
