import { describe, expect, it } from "vitest";
import {
  computeBundleSellableStock,
  parseOrderItemBundleSnapshot,
} from "../src/bundles";

describe("bundles contracts", () => {
  it("computes bundle sellable stock from bottleneck component", () => {
    const result = computeBundleSellableStock([
      { componentVariantId: "v-mug", quantity: 1, sellableStock: 10 },
      { componentVariantId: "v-spoon", quantity: 2, sellableStock: 7 },
    ]);

    expect(result.sellable).toBe(3);
    expect(result.bottleneck?.componentVariantId).toBe("v-spoon");
  });

  it("handles single-product multipacks", () => {
    const result = computeBundleSellableStock([
      { componentVariantId: "v-socks", quantity: 3, sellableStock: 11 },
    ]);

    expect(result.sellable).toBe(3);
    expect(result.bottleneck?.componentVariantId).toBe("v-socks");
  });

  it("clamps negative component stock to zero and handles empty lists", () => {
    expect(computeBundleSellableStock([])).toEqual({
      sellable: 0,
      bottleneck: null,
    });
    expect(
      computeBundleSellableStock([
        { componentVariantId: "v-a", quantity: 2, sellableStock: -4 },
        { componentVariantId: "v-b", quantity: 1, sellableStock: 5 },
      ]).sellable,
    ).toBe(0);
  });

  it("parses valid order item bundle snapshots and rejects invalid ones", () => {
    const valid = {
      bundleSnapshot: {
        bundleVariantId: "01950000-0000-7000-8000-000000000001",
        bundleSku: "SET-1",
        bundleName: "Gift Set",
        components: [
          {
            variantId: "01950000-0000-7000-8000-000000000002",
            productId: "01950000-0000-7000-8000-000000000003",
            sku: "MUG-1",
            name: "White Mug",
            quantityPerSet: 1,
            totalQuantity: 2,
          },
        ],
      },
    };
    expect(parseOrderItemBundleSnapshot(valid)).toEqual(valid.bundleSnapshot);
    expect(parseOrderItemBundleSnapshot({})).toBeNull();
    expect(
      parseOrderItemBundleSnapshot({ bundleSnapshot: { bad: true } }),
    ).toBeNull();
  });
});
