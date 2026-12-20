import { describe, expect, it } from "vitest";
import {
  assertVariantsNotUsedInActiveBundlesInTx,
  createDrizzleBundlesService,
  validateAndReplaceBundleComponentsInTx,
} from "../../src/services/bundles/bundles.service";
import { UnprocessableEntityError } from "../../src/lib/errors/domain-errors";

function createMockTx(
  rows: Array<{ id: string; kind: "STANDARD" | "BUNDLE"; sku: string }>,
) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            for: async () => rows,
          }),
        }),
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

  it("excludes self-deleted bundle variants while still rejecting external active sets", async () => {
    const queryResults: Array<
      Array<{ bundleProductName: string; bundleSku: string }>
    > = [[], [{ bundleProductName: "External Set", bundleSku: "SET-EXT" }]];
    let callIndex = 0;

    const tx = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: () => ({
                limit: async () => queryResults[callIndex++] ?? [],
              }),
            }),
          }),
        }),
      }),
    };

    await expect(
      assertVariantsNotUsedInActiveBundlesInTx(
        tx as never,
        "acc-1",
        ["var-std", "var-bundle"],
        ["var-std", "var-bundle"],
      ),
    ).resolves.toBeUndefined();

    await expect(
      assertVariantsNotUsedInActiveBundlesInTx(
        tx as never,
        "acc-1",
        ["var-std"],
        ["var-std"],
      ),
    ).rejects.toThrow("External Set (SET-EXT)");
  });

  it("rejects createSetFromOffer for ARCHIVED marketplace offers", async () => {
    const db = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn({
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    id: "offer-archived",
                    accountId: "acc-1",
                    integrationId: "int-1",
                    externalOfferId: "7782600001",
                    publicationStatus: "ARCHIVED",
                  },
                ],
              }),
            }),
          }),
        }),
    };

    const service = createDrizzleBundlesService(db as never);
    await expect(
      service.createSetFromOffer(
        {
          accountId: "acc-1",
          subjectId: "user-1",
          subjectType: "USER",
          scopes: [],
        } as never,
        {
          offerId: "offer-archived",
          name: "Archived Offer Set",
          sku: "SET-ARCHIVED",
          components: [{ componentVariantId: "comp-1", quantity: 1 }],
        },
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });
});
