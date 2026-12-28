import { describe, expect, it, vi } from "vitest";
import {
  InventoryMovementType,
  validateAndNormalizeVariantAttributes,
} from "@openbase/contracts";
import type { AuthContext } from "@openbase/authorization";
import type * as DatabaseModule from "@openbase/database";
import type { DbClient } from "@openbase/database";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../../src/lib/errors/domain-errors";

const { applyStockAdjustmentInTxMock } = vi.hoisted(() => ({
  applyStockAdjustmentInTxMock: vi.fn(),
}));

vi.mock("@openbase/database", async (importOriginal) => {
  const actual = await importOriginal<typeof DatabaseModule>();
  return {
    ...actual,
    applyStockAdjustmentInTx: applyStockAdjustmentInTxMock,
  };
});

import { createDrizzleProductsService } from "../../src/services/products.service";

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440000",
  actorId: "user-1",
  actorType: "user",
  role: "admin",
  scopes: [
    "products:read",
    "products:write",
    "inventory:read",
    "inventory:write",
  ],
};

const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440040";
const VARIANT_ID_1 = "550e8400-e29b-41d4-a716-446655440050";

describe("createDrizzleProductsService variant domain rules", () => {
  it("allows deleting the last remaining variant of a product when no reservations, bundles, or listings block it", async () => {
    const updateWhere = vi.fn().mockResolvedValue(undefined);
    const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
    let selectCount = 0;

    const makeSelectResult = (rows: unknown[]) => {
      const chain = {
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(rows),
          orderBy: vi.fn().mockReturnValue({
            for: vi.fn().mockResolvedValue(rows),
          }),
          for: vi.fn().mockResolvedValue(rows),
        }),
        innerJoin: vi.fn().mockImplementation(() => chain),
      };
      return chain;
    };

    const mockTx = {
      select: vi.fn().mockImplementation(() => {
        selectCount += 1;
        if (selectCount === 1) {
          return {
            from: vi
              .fn()
              .mockReturnValue(makeSelectResult([{ id: VARIANT_ID_1 }])),
          };
        }
        return { from: vi.fn().mockReturnValue(makeSelectResult([])) };
      }),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    };

    const mockDb = {
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(mockTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleProductsService(mockDb);

    await expect(
      service.deleteVariant(AUTH, PRODUCT_ID, VARIANT_ID_1),
    ).resolves.toBeUndefined();
    expect(updateWhere).toHaveBeenCalledTimes(1);
  });

  it("rejects deleting a variant with linked listings when unlinkListings is false and unlinks when true", async () => {
    const makeSelectResult = (rows: unknown[]) => {
      const chain = {
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(rows),
          orderBy: vi.fn().mockReturnValue({
            for: vi.fn().mockResolvedValue(rows),
          }),
          for: vi.fn().mockResolvedValue(rows),
        }),
        innerJoin: vi.fn().mockImplementation(() => chain),
      };
      return chain;
    };

    const makeTx = (withDeleteSpy: ReturnType<typeof vi.fn>) => {
      let selectCount = 0;
      return {
        select: vi.fn().mockImplementation(() => {
          selectCount += 1;
          if (selectCount === 1) {
            return {
              from: vi
                .fn()
                .mockReturnValue(makeSelectResult([{ id: VARIANT_ID_1 }])),
            };
          }
          if (selectCount === 4) {
            return {
              from: vi
                .fn()
                .mockReturnValue(makeSelectResult([{ id: "listing-1" }])),
            };
          }
          return { from: vi.fn().mockReturnValue(makeSelectResult([])) };
        }),
        delete: vi.fn().mockReturnValue({ where: withDeleteSpy }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      };
    };

    const deleteWhere1 = vi.fn().mockResolvedValue(undefined);
    const service1 = createDrizzleProductsService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(makeTx(deleteWhere1)),
      ),
    } as unknown as DbClient);

    await expect(
      service1.deleteVariant(AUTH, PRODUCT_ID, VARIANT_ID_1),
    ).rejects.toThrow(ConflictError);
    expect(deleteWhere1).not.toHaveBeenCalled();

    const deleteWhere2 = vi.fn().mockResolvedValue(undefined);
    const service2 = createDrizzleProductsService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(makeTx(deleteWhere2)),
      ),
    } as unknown as DbClient);

    await expect(
      service2.deleteVariant(AUTH, PRODUCT_ID, VARIANT_ID_1, {
        unlinkListings: true,
      }),
    ).resolves.toBeUndefined();
    expect(deleteWhere2).toHaveBeenCalledTimes(1);
  });

  it("rejects deleting a product with linked listings unless unlinkListings is true", async () => {
    const makeSelectResult = (rows: unknown[]) => {
      const chain = {
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(rows),
          orderBy: vi.fn().mockReturnValue({
            for: vi.fn().mockResolvedValue(rows),
          }),
          for: vi.fn().mockResolvedValue(rows),
        }),
        innerJoin: vi.fn().mockImplementation(() => chain),
      };
      return chain;
    };

    const makeTx = (withDeleteSpy: ReturnType<typeof vi.fn>) => {
      let selectCount = 0;
      return {
        select: vi.fn().mockImplementation(() => {
          selectCount += 1;
          if (selectCount === 1) {
            return {
              from: vi
                .fn()
                .mockReturnValue(makeSelectResult([{ id: PRODUCT_ID }])),
            };
          }
          if (selectCount === 2) {
            return {
              from: vi
                .fn()
                .mockReturnValue(makeSelectResult([{ id: VARIANT_ID_1 }])),
            };
          }
          if (selectCount === 5) {
            return {
              from: vi
                .fn()
                .mockReturnValue(makeSelectResult([{ id: "listing-1" }])),
            };
          }
          return { from: vi.fn().mockReturnValue(makeSelectResult([])) };
        }),
        delete: vi.fn().mockReturnValue({ where: withDeleteSpy }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      };
    };

    const deleteWhere1 = vi.fn().mockResolvedValue(undefined);
    const service1 = createDrizzleProductsService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(makeTx(deleteWhere1)),
      ),
    } as unknown as DbClient);

    await expect(service1.deleteProduct(AUTH, PRODUCT_ID)).rejects.toThrow(
      ConflictError,
    );
    expect(deleteWhere1).not.toHaveBeenCalled();

    const deleteWhere2 = vi.fn().mockResolvedValue(undefined);
    const service2 = createDrizzleProductsService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(makeTx(deleteWhere2)),
      ),
    } as unknown as DbClient);

    await expect(
      service2.deleteProduct(AUTH, PRODUCT_ID, { unlinkListings: true }),
    ).resolves.toBeUndefined();
    expect(deleteWhere2).toHaveBeenCalledTimes(1);
  });

  it("records initialStock as an OPENING_BALANCE movement when creating a variant", async () => {
    applyStockAdjustmentInTxMock.mockReset();
    applyStockAdjustmentInTxMock.mockResolvedValue({
      level: {},
      movement: {},
      replayed: false,
    });

    const insertValues = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ id: VARIANT_ID_1 }]),
    });

    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ id: PRODUCT_ID }]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: insertValues,
      }),
    };

    const mockDb = {
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(mockTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleProductsService(mockDb);
    vi.spyOn(service, "getProductDetail").mockResolvedValue({
      product: {
        id: PRODUCT_ID,
        accountId: AUTH.accountId,
        name: "T-Shirt",
        description: null,
        category: null,
        imageUrl: null,
        status: "ACTIVE" as never,
        metadata: {},
        variants: [
          {
            id: VARIANT_ID_1,
            accountId: AUTH.accountId,
            productId: PRODUCT_ID,
            sku: "TSHIRT-BLK-M",
            ean: null,
            name: "Black / M",
            imageUrl: null,
            priceGross: "29.99",
            currency: "EUR",
            vatRate: null,
            weightGrams: null,
            lengthMm: null,
            widthMm: null,
            heightMm: null,
            attributes: {},
            aggregateRevision: 1,
            totalOnHand: 25,
            totalReserved: 0,
            totalUnreserved: 25,
            totalSellable: 25,
            listingsCount: 0,
            createdAt: "2026-12-01T12:00:00.000Z",
            updatedAt: "2026-12-01T12:00:00.000Z",
          },
        ],
        linkedIntegrations: [],
        createdAt: "2026-12-01T12:00:00.000Z",
        updatedAt: "2026-12-01T12:00:00.000Z",
      },
      listings: [],
    });

    const created = await service.createVariant(AUTH, PRODUCT_ID, {
      name: "Black / M",
      sku: "TSHIRT-BLK-M",
      priceGross: 29.99,
      currency: "EUR",
      initialStock: 25,
      initialStockExpiresAt: "2027-02-15",
    });

    expect(created.id).toBe(VARIANT_ID_1);
    expect(applyStockAdjustmentInTxMock).toHaveBeenCalledTimes(1);
    expect(applyStockAdjustmentInTxMock).toHaveBeenCalledWith(
      mockTx,
      expect.objectContaining({
        accountId: AUTH.accountId,
        movementTypeOverride: InventoryMovementType.OPENING_BALANCE,
        input: expect.objectContaining({
          mode: "DELTA",
          variantId: VARIANT_ID_1,
          delta: 25,
          expiresAt: "2027-02-15",
        }),
      }),
    );

    await expect(
      service.createVariant(AUTH, PRODUCT_ID, {
        name: "Black / S",
        sku: "TSHIRT-BLK-S",
        priceGross: 29.99,
        currency: "EUR",
        initialStock: 0,
        initialStockExpiresAt: "2027-02-15",
      }),
    ).rejects.toThrow(UnprocessableEntityError);
  });

  it("validates and normalizes KEY -> NAME -> VALUE attributes and rejects duplicate normalized keys", async () => {
    const valid = validateAndNormalizeVariantAttributes({
      Color: { name: "Color", value: "Black" },
      size: { name: "Size", value: "M" },
    });
    expect(valid).toEqual({
      ok: true,
      value: {
        color: { name: "Color", value: "Black" },
        size: { name: "Size", value: "M" },
      },
    });

    const duplicateNormalized = validateAndNormalizeVariantAttributes({
      Color: { name: "Color", value: "Black" },
      color: { name: "Kolor", value: "Czarny" },
    });
    expect(duplicateNormalized.ok).toBe(false);

    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ id: PRODUCT_ID }]),
          }),
        }),
      }),
    };
    const mockDb = {
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(mockTx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleProductsService(mockDb);

    await expect(
      service.createVariant(AUTH, PRODUCT_ID, {
        name: "Black / M",
        sku: "TSHIRT-BLK-M",
        priceGross: 29.99,
        attributes: {
          "invalid key!": { name: "Invalid", value: "1" },
        },
      }),
    ).rejects.toThrow(UnprocessableEntityError);
  });
});
