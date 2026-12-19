import { describe, expect, it } from "vitest";
import { validateAndReplaceBundleComponentsInTx } from "../../src/services/bundles/bundles.service";

function createMockTx(
  rows: Array<{ id: string; kind: "STANDARD" | "BUNDLE"; sku: string }>,
) {
  return {
    select: () => ({
      from: () => ({
        where: async () => rows,
      }),
    }),
    delete: () => ({
      where: async () => [],
    }),
    insert: () => ({
      values: async () => [],
    }),
    update: () => ({
      set: () => ({
        where: async () => [],
      }),
    }),
    execute: async () => [],
  };
}

describe("bundles service validation", () => {
  it("rejects empty component list", async () => {
    await expect(
      validateAndReplaceBundleComponentsInTx(createMockTx([]) as never, {
        accountId: "acc-1",
        bundleVariantId: "bundle-1",
        components: [],
      }),
    ).rejects.toThrow("at least one component");
  });

  it("rejects self-referencing component", async () => {
    await expect(
      validateAndReplaceBundleComponentsInTx(createMockTx([]) as never, {
        accountId: "acc-1",
        bundleVariantId: "bundle-1",
        components: [{ componentVariantId: "bundle-1", quantity: 1 }],
      }),
    ).rejects.toThrow("cannot contain itself");
  });

  it("rejects duplicate components", async () => {
    await expect(
      validateAndReplaceBundleComponentsInTx(createMockTx([]) as never, {
        accountId: "acc-1",
        bundleVariantId: "bundle-1",
        components: [
          { componentVariantId: "comp-1", quantity: 1 },
          { componentVariantId: "comp-1", quantity: 2 },
        ],
      }),
    ).rejects.toThrow("only appear once");
  });

  it("rejects nested BUNDLE component", async () => {
    await expect(
      validateAndReplaceBundleComponentsInTx(
        createMockTx([
          { id: "comp-bundle", kind: "BUNDLE", sku: "SET-INNER" },
        ]) as never,
        {
          accountId: "acc-1",
          bundleVariantId: "bundle-1",
          components: [{ componentVariantId: "comp-bundle", quantity: 1 }],
        },
      ),
    ).rejects.toThrow("Nested sets are not supported");
  });

  it("accepts single-product multipack of a STANDARD variant", async () => {
    await expect(
      validateAndReplaceBundleComponentsInTx(
        createMockTx([
          { id: "comp-socks", kind: "STANDARD", sku: "SOCKS-BLK" },
        ]) as never,
        {
          accountId: "acc-1",
          bundleVariantId: "bundle-3pack",
          components: [{ componentVariantId: "comp-socks", quantity: 3 }],
        },
      ),
    ).resolves.toBeUndefined();
  });
});
