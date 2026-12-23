import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import type { AuthContext } from "@openbase/authorization";
import {
  accounts,
  createDb,
  inventoryLevels,
  products,
  productVariants,
  users,
} from "@openbase/database";
import { createDrizzleDeliveriesService } from "../../src/services/deliveries/deliveries.service";
import { createDrizzleDeliveryOrdersService } from "../../src/services/delivery-orders.service";

it.skipIf(process.env.RUN_PG_INTEGRATION !== "true")(
  "receives only the remaining units of a delivery order and deduplicates retries",
  async () => {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("Provide a migrated PostgreSQL test database.");
    const db = createDb(url);
    const auth: AuthContext = {
      accountId: randomUUID(),
      actorId: randomUUID(),
      actorType: "user",
      role: "admin",
      scopes: ["inventory:read", "inventory:write"],
    };
    const { accountId } = auth;
    try {
      await db
        .insert(accounts)
        .values({ id: accountId, name: "Warehouse", slug: accountId });
      await db.insert(users).values({
        id: auth.actorId,
        accountId,
        email: accountId + "@example.test",
        role: "admin",
      });
      const productId = randomUUID();
      const variantId = randomUUID();
      await db
        .insert(products)
        .values({ id: productId, accountId, name: "Pillow" });
      await db.insert(productVariants).values({
        id: variantId,
        accountId,
        productId,
        name: "Soft",
        sku: "PILLOW-1",
      });
      const docs = createDrizzleDeliveryOrdersService(db);
      const receipts = createDrizzleDeliveriesService(db);
      const doc = await docs.create(
        auth,
        { items: [{ variantId, quantity: 5 }] },
        auth.actorId,
      );
      expect(doc.status).toBe("OPEN");
      const [line] = doc.items;
      if (!line) throw new Error("No order line");
      const stock = async () => {
        const [level] = await db
          .select()
          .from(inventoryLevels)
          .where(eq(inventoryLevels.variantId, variantId));
        return level?.onHand ?? 0;
      };
      expect(await stock()).toBe(0);
      const receive = (quantity: number, key: string) =>
        receipts.createDelivery(
          auth,
          {
            deliveryOrderId: doc.id,
            items: [{ variantId, deliveryOrderItemId: line.id, quantity }],
          },
          key,
        );
      const key = randomUUID();
      const first = await receive(2, key);
      expect((await receive(2, key)).id).toBe(first.id);
      expect(await stock()).toBe(2);
      expect((await docs.list(auth)).data[0]).toMatchObject({
        status: "PARTIALLY_RECEIVED",
        items: [{ receivedQuantity: 2, remainingQuantity: 3 }],
      });
      await expect(receive(4, randomUUID())).rejects.toThrow(
        /remaining amount/,
      );
      expect(await stock()).toBe(2);
      const second = await receive(3, randomUUID());
      expect(second.number).not.toBe(first.number);
      expect((await docs.get(auth, doc.id)).status).toBe("RECEIVED");
      expect(await stock()).toBe(5);
    } finally {
      try {
        await db.delete(accounts).where(eq(accounts.id, accountId));
      } finally {
        await db.close();
      }
    }
  },
);
