import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  DEFAULT_FEATURE_FLAGS,
  type OrderLineItemResponse,
} from "@openbase/contracts";
import { AuthProvider } from "@/components/layout/auth-context";
import { computeVariantMargin } from "@/features/products/margin";
import { computeOrderEstimatedMargin } from "@/features/orders/order-margin";
import { VariantFormFields } from "@/features/products/variant-form-fields";
import { OrderItemsTable } from "@/features/orders/order-items-table";
import { createTestWrapper } from "./test-utils";

describe("computeVariantMargin", () => {
  it("computes profit and margin % using integer cents", () => {
    const result = computeVariantMargin("100.00", "60.00");
    expect(result).toEqual({
      profitPerUnit: 40,
      marginPercent: 40,
      isLossOrZero: false,
    });
  });

  it("flags loss or zero profit", () => {
    expect(computeVariantMargin("50.00", "60.00")?.isLossOrZero).toBe(true);
    expect(computeVariantMargin("50.00", "50.00")?.isLossOrZero).toBe(true);
  });

  it("returns null when purchase cost is empty", () => {
    expect(computeVariantMargin("100.00", "")).toBeNull();
    expect(computeVariantMargin("100.00", null)).toBeNull();
  });
});

describe("computeOrderEstimatedMargin", () => {
  const baseItem = (
    overrides: Partial<OrderLineItemResponse>,
  ): OrderLineItemResponse => ({
    id: "item-1",
    orderId: "ord-1",
    sku: "SKU-1",
    ean: null,
    name: "Item",
    quantity: 1,
    unitPriceGross: "100.00",
    vatRate: "23.00",
    metadata: {},
    createdAt: "2026-12-08T10:00:00.000Z",
    ...overrides,
  });

  it("returns COMPLETE when all items have SNAPSHOT cost in matching currency", () => {
    const result = computeOrderEstimatedMargin(
      [
        baseItem({
          quantity: 2,
          unitPriceGross: "100.00",
          unitPurchasePriceGross: "60.00",
          unitPurchasePriceCurrency: "PLN",
          purchasePriceSource: "SNAPSHOT",
        }),
      ],
      "PLN",
    );
    expect(result).toMatchObject({
      status: "COMPLETE",
      coveredItemCount: 1,
      totalItemCount: 1,
      coveredRevenue: 200,
      coveredCost: 120,
      estimatedProfit: 80,
      marginPercent: 40,
      hasFallback: false,
      hasCurrencyMismatch: false,
    });
  });

  it("returns ESTIMATED when all items are covered but at least one uses VARIANT_FALLBACK", () => {
    const result = computeOrderEstimatedMargin(
      [
        baseItem({
          unitPurchasePriceGross: "60.00",
          unitPurchasePriceCurrency: "PLN",
          purchasePriceSource: "VARIANT_FALLBACK",
        }),
      ],
      "PLN",
    );
    expect(result.status).toBe("ESTIMATED");
    expect(result.hasFallback).toBe(true);
  });

  it("returns PARTIAL when some items lack cost or have currency mismatch", () => {
    const result = computeOrderEstimatedMargin(
      [
        baseItem({
          id: "item-1",
          unitPriceGross: "100.00",
          unitPurchasePriceGross: "50.00",
          unitPurchasePriceCurrency: "PLN",
          purchasePriceSource: "SNAPSHOT",
        }),
        baseItem({
          id: "item-2",
          unitPriceGross: "80.00",
          unitPurchasePriceGross: "40.00",
          unitPurchasePriceCurrency: "EUR",
          purchasePriceSource: "SNAPSHOT",
        }),
      ],
      "PLN",
    );
    expect(result).toMatchObject({
      status: "PARTIAL",
      coveredItemCount: 1,
      totalItemCount: 2,
      coveredRevenue: 100,
      coveredCost: 50,
      estimatedProfit: 50,
      hasCurrencyMismatch: true,
    });
  });

  it("returns UNAVAILABLE when no items have matching-currency cost", () => {
    const result = computeOrderEstimatedMargin(
      [baseItem({ unitPurchasePriceGross: null, purchasePriceSource: null })],
      "PLN",
    );
    expect(result.status).toBe("UNAVAILABLE");
  });
});

describe("VariantFormFields UX & feature flag gating", () => {
  it("keeps optional parameters collapsed by default and auto-expands on validation error", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider user={null} features={DEFAULT_FEATURE_FLAGS}>
          <VariantFormFields
            mode="create"
            productName="Test"
            isPending={false}
            error={null}
            idPrefix="test-var"
            submitLabel="Save"
            pendingLabel="Saving"
            onSubmit={vi.fn()}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const toggle = screen.getByRole("button", { name: /Optional Parameters/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Add parameter")).toBeNull();
    expect(screen.queryByLabelText(/Purchase cost/i)).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Add parameter")).toBeTruthy();
  });

  it("renders purchase price input and muted read-only margin summary only when purchaseCost flag is enabled", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: false, purchaseCost: true }}
        >
          <VariantFormFields
            mode="create"
            productName="Test"
            isPending={false}
            error={null}
            idPrefix="test-var"
            submitLabel="Save"
            pendingLabel="Saving"
            onSubmit={vi.fn()}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const priceInput = screen.getByLabelText(/Gross price/i);
    const costInput = screen.getByLabelText(/Purchase cost/i);
    expect(screen.queryByTestId("variant-margin-summary")).toBeNull();

    fireEvent.change(priceInput, { target: { value: "100.00" } });
    fireEvent.change(costInput, { target: { value: "60.00" } });

    const summary = screen.getByTestId("variant-margin-summary");
    expect(summary.textContent).toContain("40.0%");
  });
});

describe("OrderItemsTable estimated margin display", () => {
  it("shows fallback label, partial margin notice, and fee-exclusion disclaimer when purchaseCost is enabled", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: false, purchaseCost: true }}
        >
          <OrderItemsTable
            currency="PLN"
            items={[
              {
                id: "item-1",
                orderId: "ord-1",
                sku: "SKU-1",
                ean: null,
                name: "Item 1",
                quantity: 1,
                unitPriceGross: "100.00",
                unitPurchasePriceGross: "60.00",
                unitPurchasePriceCurrency: "PLN",
                purchasePriceSource: "VARIANT_FALLBACK",
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
              {
                id: "item-2",
                orderId: "ord-1",
                sku: "SKU-2",
                ean: null,
                name: "Item 2",
                quantity: 1,
                unitPriceGross: "50.00",
                unitPurchasePriceGross: null,
                unitPurchasePriceCurrency: null,
                purchasePriceSource: null,
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
            ]}
            summary={{
              totalGross: "150.00",
              totalUnits: 2,
              deliveryCostAmount: "0.00",
            }}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.getByText(/current variant cost/i)).toBeTruthy();
    const marginBox = screen.getByTestId("order-estimated-margin");
    expect(marginBox.textContent).toContain(
      "Partial product margin (1 of 2 items)",
    );
    expect(marginBox.textContent).toContain(
      "Excludes shipping and marketplace fees. Not accounting profit.",
    );
  });
});
