import { expect, it, vi } from "vitest";
import {
  type DbClient,
  inventoryLots,
  deliveryItems,
} from "@openbase/database";
import { createDrizzleInventoryService } from "../../src/services/inventory.service";

const auth = {
  accountId: "account",
  actorType: "user" as const,
  actorId: "user",
  role: "manager" as const,
  scopes: ["inventory:write"] as const,
};
const expectedUpdatedAt = "2026-03-01T10:00:00.000Z";
const lot = {
  id: "lot",
  accountId: "account",
  variantId: "v",
  sourceMovementId: "receipt",
  initialQuantity: 120,
  remainingQuantity: 100,
  expiresAt: null,
  receivedAt: new Date(expectedUpdatedAt),
  updatedAt: new Date(expectedUpdatedAt),
  createdAt: new Date(expectedUpdatedAt),
};
function fixture(lots = [lot]) {
  const links = [
    {
      item: {
        id: "item",
        lotId: "lot",
        quantity: 120,
        deliveryId: "delivery",
        variantId: "v",
        unitPurchasePriceGross: "12.50",
        currency: "PLN",
        deliveryOrderItemId: "orderItem",
      },
      number: "PZ",
    },
  ];
  const locked = vi
    .fn()
    .mockResolvedValueOnce(links)
    .mockResolvedValueOnce(lots);
  const writes = vi.fn();
  const tx = {
    select: () => tx,
    from: () => tx,
    innerJoin: () => tx,
    where: () => tx,
    orderBy: () => tx,
    for: locked,
    update: (table: unknown) => ({
      set: (fields: object) => {
        writes(table, fields);
        return { where: () => ({ returning: () => [{ ...lot, ...fields }] }) };
      },
    }),
    insert: (table: unknown) => ({
      values: (fields: object) => {
        writes(table, fields);
        return { returning: () => [{ ...fields, id: "new" }] };
      },
    }),
  };
  const db = {
    transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx),
  };
  return {
    writes,
    service: createDrizzleInventoryService(db as unknown as DbClient),
  };
}
it("splits remaining units while preserving consumed quantity and receipt cost", async () => {
  const { service, writes } = fixture();
  const result = await service.updateInventoryLot(auth, "lot", {
    expectedUpdatedAt,
    expiresAt: "2027-01-15",
    splitOff: [
      { quantity: 50, expiresAt: "2027-02-28" },
      { quantity: 20, expiresAt: "2027-04-30" },
    ],
  });
  expect(result).toMatchObject({ initialQuantity: 50, remainingQuantity: 30 });
  expect(writes).toHaveBeenCalledWith(
    inventoryLots,
    expect.objectContaining({
      initialQuantity: 50,
      remainingQuantity: 50,
      sourceMovementId: "receipt",
    }),
  );
  expect(writes).toHaveBeenCalledWith(
    deliveryItems,
    expect.objectContaining({
      quantity: 20,
      unitPurchasePriceGross: "12.50",
      deliveryOrderItemId: "orderItem",
      lotId: "new",
    }),
  );
  expect(writes).toHaveBeenCalledWith(
    deliveryItems,
    expect.objectContaining({ quantity: 50, expiresAt: "2027-01-15" }),
  );
});
it("rejects allocation of the entire remaining quantity before writing", async () => {
  const { service, writes } = fixture();
  await expect(
    service.updateInventoryLot(auth, "lot", {
      expectedUpdatedAt,
      expiresAt: null,
      splitOff: [{ quantity: 100, expiresAt: null }],
    }),
  ).rejects.toMatchObject({ statusCode: 422 });
  expect(writes).not.toHaveBeenCalled();
});
it("rejects stale bulk selections before writing any date", async () => {
  const { service, writes } = fixture([
    lot,
    { ...lot, id: "other", updatedAt: new Date("2026-03-02") },
  ]);
  await expect(
    service.updateInventoryLot(auth, "lot", {
      expectedUpdatedAt,
      expiresAt: "2027-01-01",
      additionalLots: [{ id: "other", expectedUpdatedAt }],
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(writes).not.toHaveBeenCalled();
});
