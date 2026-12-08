import { describe, expect, it } from "vitest";
import { computeOrderPricingBreakdown } from "@/features/orders/order-items-table";

describe("computeOrderPricingBreakdown", () => {
  it("computes products subtotal and paid shipping without adjustment when totals match", () => {
    const result = computeOrderPricingBreakdown({
      items: [
        { unitPriceGross: "9.90", quantity: 1 },
        { unitPriceGross: "9.90", quantity: 1 },
      ],
      totalGross: "34.79",
      deliveryCostAmount: "14.99",
    });

    expect(result).toEqual({
      itemsSubtotal: 19.8,
      deliveryCost: 14.99,
      adjustment: null,
      inferredShipping: null,
      totalGross: 34.79,
    });
  });

  it("preserves explicit zero delivery cost for free shipping", () => {
    const result = computeOrderPricingBreakdown({
      items: [{ unitPriceGross: "19.80", quantity: 2 }],
      totalGross: "39.60",
      deliveryCostAmount: "0.00",
    });

    expect(result).toEqual({
      itemsSubtotal: 39.6,
      deliveryCost: 0,
      adjustment: null,
      inferredShipping: null,
      totalGross: 39.6,
    });
  });

  it("calculates signed adjustment when vouchers or discounts change the order total", () => {
    const result = computeOrderPricingBreakdown({
      items: [
        { unitPriceGross: "9.90", quantity: 1 },
        { unitPriceGross: "9.90", quantity: 1 },
      ],
      totalGross: "29.79",
      deliveryCostAmount: "14.99",
    });

    expect(result).toEqual({
      itemsSubtotal: 19.8,
      deliveryCost: 14.99,
      adjustment: -5,
      inferredShipping: null,
      totalGross: 29.79,
    });
  });

  it("infers shipping and fees when delivery cost metadata is absent and total exceeds items", () => {
    const inferred = computeOrderPricingBreakdown({
      items: [
        { unitPriceGross: "9.90", quantity: 1 },
        { unitPriceGross: "9.90", quantity: 1 },
      ],
      totalGross: "34.79",
      deliveryCostAmount: null,
    });

    expect(inferred).toEqual({
      itemsSubtotal: 19.8,
      deliveryCost: null,
      adjustment: null,
      inferredShipping: 14.99,
      totalGross: 34.79,
    });

    const exact = computeOrderPricingBreakdown({
      items: [{ unitPriceGross: "19.80", quantity: 1 }],
      totalGross: "19.80",
      deliveryCostAmount: null,
    });

    expect(exact).toEqual({
      itemsSubtotal: 19.8,
      deliveryCost: null,
      adjustment: null,
      inferredShipping: null,
      totalGross: 19.8,
    });
  });
});
