import { describe, expect, it } from "vitest";
import { computeBundleSellableStock } from "@openbase/contracts";
import { productBundleComponents } from "../src/schema/bundles";
import { productVariants } from "../src/schema/products";
import { computeBundleSellableInTx } from "../src/inventory/bundles";

describe("database bundles schema & calculation", () => {
  it("defines kind column on productVariants and product_bundle_components table", () => {
    expect(productVariants.kind).toBeDefined();
    expect(productBundleComponents.bundleVariantId).toBeDefined();
    expect(productBundleComponents.componentVariantId).toBeDefined();
    expect(productBundleComponents.quantity).toBeDefined();
  });

  it("computes bundle sellable stock and identifies bottleneck from component levels", async () => {
    let callIdx = 0;
    const fakeTx = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: () => ({
                orderBy: async () => [
                  {
                    bundleVariantId: "bundle-1",
                    componentVariantId: "comp-mug",
                    productId: "prod-mug",
                    productName: "Mug",
                    variantName: "White",
                    sku: "MUG-W",
                    ean: null,
                    imageUrl: null,
                    productImageUrl: null,
                    quantity: 1,
                    sortOrder: 0,
                    weightGrams: 300,
                    purchasePriceGross: "10.00",
                    currency: "PLN",
                  },
                  {
                    bundleVariantId: "bundle-1",
                    componentVariantId: "comp-spoon",
                    productId: "prod-spoon",
                    productName: "Spoon",
                    variantName: "Gold",
                    sku: "SPOON-G",
                    ean: null,
                    imageUrl: null,
                    productImageUrl: null,
                    quantity: 2,
                    sortOrder: 1,
                    weightGrams: 50,
                    purchasePriceGross: "5.00",
                    currency: "PLN",
                  },
                ],
              }),
            }),
          }),
          where: async () => {
            callIdx += 1;
            if (callIdx === 1) {
              return [
                {
                  variantId: "comp-mug",
                  onHand: 10,
                  reserved: 2,
                  safetyStock: 0,
                },
                {
                  variantId: "comp-spoon",
                  onHand: 7,
                  reserved: 0,
                  safetyStock: 0,
                },
              ];
            }
            return [];
          },
        }),
      }),
    };

    const result = await computeBundleSellableInTx(
      fakeTx as never,
      "acc-1",
      "bundle-1",
    );
    expect(result.sellable).toBe(3);
    expect(result.bottleneck?.componentVariantId).toBe("comp-spoon");
    expect(result.components.find((c) => c.isBottleneck)?.sku).toBe("SPOON-G");
    expect(computeBundleSellableStock(result.components).sellable).toBe(3);
  });
});
