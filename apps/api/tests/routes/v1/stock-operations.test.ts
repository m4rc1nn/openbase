import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  accounts,
  products,
  productVariants,
  createDb,
  orders,
  eq,
  releaseOrderInventoryInTx,
  fulfillOrderInventoryInTx,
} from "@openbase/database";
import {
  manualTotal,
  stockOperations,
} from "../../../src/services/stock-operations";
import { createJwtTestContext } from "./test-helpers";
const example = {
  requestId: randomUUID(),
  address: {
    name: "Anna",
    email: "anna@example.com",
    street: "Test",
    buildingNumber: "1",
    postalCode: "00-001",
    city: "Warszawa",
    countryCode: "PL",
  },
  deliveryMethod: "Kurier",
  deliveryCents: 101,
  notes: "",
  payment: "transfer" as const,
  paid: true,
  items: [{ id: randomUUID(), priceCents: 333, quantity: 3 }],
};
it("sums cents and rejects duplicate products or prepaid COD", () => {
  expect(manualTotal(example)).toBe("11.00");
  expect(() =>
    manualTotal({ ...example, items: [...example.items, ...example.items] }),
  ).toThrow();
  expect(() => manualTotal({ ...example, payment: "cod" })).toThrow();
});
it("requires stock access and validates positive quantities", async () => {
  const ctx = await createJwtTestContext();
  const app = await ctx.createApp();
  try {
    for (const allowed of [false, true]) {
      const token = await ctx.signUserToken({
        scopes: allowed ? ["orders:write", "inventory:read"] : ["orders:write"],
      });
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/orders/manual",
        headers: { authorization: "Bearer " + token },
        payload: { ...example, items: [{ ...example.items[0], quantity: 0 }] },
      });
      expect(res.statusCode).toBe(allowed ? 400 : 403);
    }
  } finally {
    await app.close();
  }
});
it.runIf(process.env.RUN_PG_INTEGRATION === "true")(
  "posts counts, reserves once, rolls back shortages, releases and dispatches",
  async () => {
    if (!process.env.DATABASE_URL) throw new Error("Missing test database URL");
    const db = createDb(process.env.DATABASE_URL);
    const accountId = randomUUID(),
      productId = randomUUID(),
      id = example.items[0]?.id ?? randomUUID();
    const auth = {
      actorId: "operator",
      actorType: "user",
      accountId,
      role: "admin",
      scopes: [],
    } as const;
    const service = stockOperations(db);
    const ctx = await createJwtTestContext();
    const app = await ctx.createApp({ stockOperations: service });
    try {
      await db
        .insert(accounts)
        .values({ id: accountId, name: "test", slug: accountId });
      await db
        .insert(products)
        .values({ id: productId, accountId, name: "Sample" });
      await db
        .insert(productVariants)
        .values({ accountId, productId, id, sku: "ONE", name: "Red" });
      const input = {
        scope: "full" as const,
        revision: 0,
        post: false,
        lines: [{ id, version: 0, onHand: 0, count: 5 }],
      };
      const writer = await ctx.signUserToken({
        accountId,
        scopes: ["inventory:read", "inventory:write"],
      });
      const saved = await app.inject({
        method: "POST",
        url: "/api/v1/inventory/counts",
        headers: { authorization: "Bearer " + writer },
        payload: {
          ...input,
          lines: [{ id, version: 0, onHand: 0, count: null }],
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const draft = saved.json();
      expect(draft.lines[0].count).toBeNull();
      expect(
        await service.sheet({ ...auth, accountId: randomUUID() }, draft.id),
      ).toBeUndefined();
      expect((await service.choices(auth))[0]?.onHand).toBe(0);
      const post = { ...input, post: true, id: draft.id, revision: 1 };
      await service.save(auth, post);
      await expect(service.save(auth, post)).rejects.toThrow();
      const token = await ctx.signUserToken({
        accountId,
        scopes: ["orders:write", "inventory:read"],
      });
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/orders/manual",
        headers: { authorization: "Bearer " + token },
        payload: example,
      });
      expect(res.statusCode, res.body).toBe(200);
      const order = await service.create(auth, example);
      expect(order.id).toBe(res.json().id);
      await expect(
        service.create(auth, { ...example, requestId: randomUUID() }),
      ).rejects.toThrow();
      expect(
        await db.select().from(orders).where(eq(orders.accountId, accountId)),
      ).toHaveLength(1);
      expect((await service.choices(auth))[0]?.sellable).toBe(2);
      await expect(
        service.save(auth, { ...input, post: true }),
      ).rejects.toThrow();
      await db.transaction((tx) =>
        releaseOrderInventoryInTx(tx, { ...auth, orderId: order.id }),
      );
      expect((await service.choices(auth))[0]?.sellable).toBe(5);
      const next = await service.create(auth, {
        ...example,
        requestId: randomUUID(),
        payment: "cod",
        paid: false,
      });
      const [cod] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, next.id));
      expect(cod).toMatchObject({
        status: "PAID",
        paymentStatus: "CASH_ON_DELIVERY",
        metadata: { codSettlement: { totalDue: "11.00" } },
      });
      await db.transaction((tx) =>
        fulfillOrderInventoryInTx(tx, { ...auth, orderId: next.id }),
      );
      expect((await service.choices(auth))[0]).toMatchObject({
        onHand: 2,
        sellable: 2,
      });
    } finally {
      await app.close();
      await db.close();
    }
  },
);
