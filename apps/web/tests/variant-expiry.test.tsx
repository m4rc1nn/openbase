import {
  InventoryMovementType,
  InventoryReferenceType,
  type ProductVariant,
} from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/openbase/toast-provider";
import {
  classifyExpiryDate,
  formatIsoCalendarDate,
  getNearExpiryCutoffIsoDate,
  summarizeProductExpiry,
} from "@/features/products/expiry";
import { ProductMovementsTable } from "@/features/products/product-movements-table";
import { VariantLotsList } from "@/features/products/variant-lots-list";
import { VariantStockAdjustmentDialog } from "@/features/products/variant-stock-adjustment-dialog";
import type * as ApiModule from "@/lib/api";
import type * as InventoryApiModule from "@/lib/api/inventory";
import { createTestWrapper } from "./test-utils";

const mockListInventoryLevels = vi.fn();
const mockAdjustInventoryStock = vi.fn();
const mockListInventoryLots = vi.fn();

vi.mock("@/lib/api/inventory", async (importOriginal) => {
  const actual = await importOriginal<typeof InventoryApiModule>();
  return {
    ...actual,
    listInventoryLevels: (...args: unknown[]) =>
      mockListInventoryLevels(...args),
    adjustInventoryStock: (...args: unknown[]) =>
      mockAdjustInventoryStock(...args),
    listInventoryLots: (...args: unknown[]) => mockListInventoryLots(...args),
  };
});

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    listInventoryLevels: (...args: unknown[]) =>
      mockListInventoryLevels(...args),
    adjustInventoryStock: (...args: unknown[]) =>
      mockAdjustInventoryStock(...args),
    listInventoryLots: (...args: unknown[]) => mockListInventoryLots(...args),
  };
});

const sampleVariant: ProductVariant = {
  id: "01900000-0000-7000-8000-000000000002",
  accountId: "01900000-0000-7000-8000-000000000001",
  productId: "01900000-0000-7000-8000-000000000003",
  sku: "MILK-1L",
  ean: null,
  name: "1L Bottle",
  priceGross: "5.99",
  purchasePriceGross: null,
  currency: "PLN",
  vatRate: "5.00",
  weightGrams: null,
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  attributes: {},
  aggregateRevision: 2,
  totalOnHand: 10,
  totalReserved: 0,
  totalUnreserved: 10,
  totalSellable: 10,
  safetyStock: 0,
  plannedIncomingQuantity: 0,
  sold30d: 0,
  nearestExpiresAt: "2027-01-15",
  nearExpiryQuantity: 4,
  listingsCount: 0,
  usedInBundlesCount: 0,
  createdAt: "2026-11-28T12:00:00.000Z",
  updatedAt: "2026-11-28T12:00:00.000Z",
};

describe("Expiry date classification and product aggregation helpers", () => {
  it("classifies expired, <= 2 months near-expiry (with month-end clamping), and future dates", () => {
    const ref = new Date(2026, 11, 31); // 2026-12-31
    expect(getNearExpiryCutoffIsoDate(ref)).toBe("2027-02-28");

    expect(classifyExpiryDate("2026-12-30", ref)).toBe("expired");
    expect(classifyExpiryDate("2026-12-31", ref)).toBe("near");
    expect(classifyExpiryDate("2027-02-28", ref)).toBe("near");
    expect(classifyExpiryDate("2027-03-01", ref)).toBe("ok");
    expect(classifyExpiryDate(null, ref)).toBeNull();
    expect(formatIsoCalendarDate("2027-01-15", "en")).toContain("2027");
  });

  it("summarizes earliest expiry date and summed near-expiry quantity across product variants", () => {
    const summary = summarizeProductExpiry([
      { nearestExpiresAt: "2027-03-01", nearExpiryQuantity: 0 },
      { nearestExpiresAt: "2027-01-10", nearExpiryQuantity: 4 },
      { nearestExpiresAt: "2027-01-25", nearExpiryQuantity: 6 },
    ]);
    expect(summary).toEqual({
      nearestExpiresAt: "2027-01-10",
      nearExpiryQuantity: 10,
    });
  });
});

describe("VariantStockAdjustmentDialog optional expiry date", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListInventoryLevels.mockResolvedValue({
      data: [
        {
          id: "lvl-1",
          accountId: sampleVariant.accountId,
          variantId: sampleVariant.id,
          productId: sampleVariant.productId,
          productName: "Organic Milk",
          variantName: sampleVariant.name,
          sku: sampleVariant.sku,
          ean: null,
          onHand: 10,
          reserved: 0,
          unreserved: 10,
          safetyStock: 0,
          sellable: 10,
          stockVersion: 3,
          aggregateRevision: 2,
          updatedAt: "2026-12-01T12:00:00.000Z",
        },
      ],
      pageInfo: { nextCursor: null, hasMore: false, limit: 1 },
    });
    mockAdjustInventoryStock.mockResolvedValue({
      level: { sellable: 15 },
      movement: { id: "mov-1" },
      replayed: false,
    });
  });

  it("shows expiry date input only when increasing stock (DELTA > 0 or SET increase) and omits it on reductions", async () => {
    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <ToastProvider>
          <VariantStockAdjustmentDialog
            productId={sampleVariant.productId}
            productName="Organic Milk"
            variant={sampleVariant}
            initialMode="DELTA"
            onClose={vi.fn()}
          />
        </ToastProvider>
      </Wrapper>,
    );

    // Initially DELTA = 1 (> 0) -> expiry date input is visible
    const expiryInput = await screen.findByLabelText("Expiry date (optional)");
    expect(expiryInput).toBeTruthy();

    // Changing delta to -3 hides expiry input
    const deltaInput = screen.getByLabelText("Quantity delta");
    fireEvent.change(deltaInput, { target: { value: "-3" } });
    expect(screen.queryByLabelText("Expiry date (optional)")).toBeNull();

    // Switching back to +5 restores expiry input and submits expiresAt
    fireEvent.change(deltaInput, { target: { value: "5" } });
    const restoredExpiry = screen.getByLabelText("Expiry date (optional)");
    fireEvent.change(restoredExpiry, { target: { value: "2027-01-20" } });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Fresh delivery" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Apply Adjustment" }));

    await waitFor(() => {
      expect(mockAdjustInventoryStock).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "DELTA",
          variantId: sampleVariant.id,
          delta: 5,
          expiresAt: "2027-01-20",
          reason: "Fresh delivery",
        }),
        expect.any(String),
      );
    });
  });

  it("shows expiry date input in SET mode only when target quantity exceeds current on-hand stock", async () => {
    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <ToastProvider>
          <VariantStockAdjustmentDialog
            productId={sampleVariant.productId}
            productName="Organic Milk"
            variant={sampleVariant}
            initialMode="SET"
            onClose={vi.fn()}
          />
        </ToastProvider>
      </Wrapper>,
    );

    const quantityInput = await screen.findByLabelText(
      "Exact on-hand quantity",
    );
    // Initial quantity equals onHand (10) -> expiry input hidden
    expect(screen.queryByLabelText("Expiry date (optional)")).toBeNull();

    // Lowering quantity to 8 -> expiry input remains hidden
    fireEvent.change(quantityInput, { target: { value: "8" } });
    expect(screen.queryByLabelText("Expiry date (optional)")).toBeNull();

    // Increasing quantity to 14 -> expiry input appears and submits expiresAt
    fireEvent.change(quantityInput, { target: { value: "14" } });
    const expiryInput = screen.getByLabelText("Expiry date (optional)");
    fireEvent.change(expiryInput, { target: { value: "2027-02-15" } });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Stock count gain" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Apply Adjustment" }));

    await waitFor(() => {
      expect(mockAdjustInventoryStock).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "SET",
          variantId: sampleVariant.id,
          quantity: 14,
          expiresAt: "2027-02-15",
          reason: "Stock count gain",
        }),
        expect.any(String),
      );
    });
  });
});

describe("VariantLotsList and ProductMovementsTable expiry presentation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("marks expired lots as skipped on sales, highlights soonest valid lot as next on dispatch, and distinguishes inherited migrated lots", async () => {
    mockListInventoryLots.mockResolvedValue({
      data: [
        {
          id: "lot-expired",
          accountId: sampleVariant.accountId,
          variantId: sampleVariant.id,
          sourceMovementId: "mov-0",
          isInherited: false,
          receivedAt: "2026-09-01T10:00:00.000Z",
          expiresAt: "2020-01-01",
          initialQuantity: 2,
          remainingQuantity: 2,
          createdAt: "2026-09-01T10:00:00.000Z",
          updatedAt: "2026-09-01T10:00:00.000Z",
        },
        {
          id: "lot-delivery",
          accountId: sampleVariant.accountId,
          variantId: sampleVariant.id,
          sourceMovementId: "mov-1",
          isInherited: false,
          receivedAt: "2026-12-03T10:00:00.000Z",
          expiresAt: "2099-01-15",
          initialQuantity: 10,
          remainingQuantity: 10,
          createdAt: "2026-12-03T10:00:00.000Z",
          updatedAt: "2026-12-03T10:00:00.000Z",
        },
        {
          id: "lot-legacy",
          accountId: sampleVariant.accountId,
          variantId: sampleVariant.id,
          sourceMovementId: null,
          isInherited: true,
          receivedAt: "2026-10-01T10:00:00.000Z",
          expiresAt: null,
          initialQuantity: 8,
          remainingQuantity: 3,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    });

    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <div>
          <VariantLotsList variantId={sampleVariant.id} />
          <ProductMovementsTable
            movements={[
              {
                id: "mov-1",
                accountId: sampleVariant.accountId,
                variantId: sampleVariant.id,
                sku: sampleVariant.sku,
                type: InventoryMovementType.RECEIPT,
                deltaOnHand: 10,
                deltaReserved: 0,
                resultingOnHand: 13,
                resultingReserved: 0,
                resultingStockVersion: 2,
                resultingAggregateRevision: 2,
                expiresAt: "2099-01-15",
                reason: "Supplier batch #42",
                referenceType: InventoryReferenceType.MANUAL,
                referenceId: null,
                actorId: "user-1",
                actorType: "USER",
                createdAt: "2026-12-03T10:00:00.000Z",
              },
            ]}
          />
        </div>
      </Wrapper>,
    );

    expect(
      await screen.findByText("Inherited opening stock (migrated)"),
    ).toBeTruthy();
    expect(
      screen.getByText(/not a verified supplier delivery date/i),
    ).toBeTruthy();
    expect(screen.getByText("Skipped on sales")).toBeTruthy();
    expect(screen.getByText("#1 · Next on dispatch")).toBeTruthy();
    expect(screen.getByText("#2")).toBeTruthy();
    expect(screen.getByText("2 / 2 pcs")).toBeTruthy();
    expect(screen.getByText("3 / 8 pcs")).toBeTruthy();
    expect(screen.getByText("10 / 10 pcs")).toBeTruthy();
    expect(screen.getAllByText(/2099/).length).toBeGreaterThanOrEqual(2);
  });
});
