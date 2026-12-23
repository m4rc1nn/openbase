import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import {
  accounts,
  createDb,
  integrations,
  orders,
  outboxEvents,
  webhookEvents,
  type DbClient,
} from "../../src/index";

const RUN_INTEGRATION = process.env.RUN_PG_INTEGRATION === "true";
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://openbase:openbase_dev_password@localhost:5432/openbase";

describe.skipIf(!RUN_INTEGRATION)("PostgreSQL 17 integration suite", () => {
  let db: DbClient;

  beforeAll(() => {
    db = createDb(DATABASE_URL);
  });

  afterAll(async () => {
    await db.close();
  });

  it("enforces atomic webhook deduplication per (source, integration_id, external_event_id)", async () => {
    const [account] = await db
      .insert(accounts)
      .values({ name: "PG Test Account", slug: `pg-test-${Date.now()}` })
      .returning();
    if (!account) throw new Error("Failed to insert test account");

    try {
      const [integration] = await db
        .insert(integrations)
        .values({
          accountId: account.id,
          name: "PG Allegro",
          type: "MARKETPLACE",
          provider: "ALLEGRO",
          encryptedCredentials: { ciphertext: "a", iv: "b", tag: "c" },
        })
        .returning();
      if (!integration) throw new Error("Failed to insert test integration");

      const first = await db
        .insert(webhookEvents)
        .values({
          source: "ALLEGRO",
          integrationId: integration.id,
          externalEventId: "evt-unique-1",
          eventType: "ORDER_CREATED",
          payload: { ok: true },
        })
        .onConflictDoNothing({
          target: [
            webhookEvents.source,
            webhookEvents.integrationId,
            webhookEvents.externalEventId,
          ],
        })
        .returning({ id: webhookEvents.id });

      const duplicate = await db
        .insert(webhookEvents)
        .values({
          source: "ALLEGRO",
          integrationId: integration.id,
          externalEventId: "evt-unique-1",
          eventType: "ORDER_CREATED",
          payload: { ok: true },
        })
        .onConflictDoNothing({
          target: [
            webhookEvents.source,
            webhookEvents.integrationId,
            webhookEvents.externalEventId,
          ],
        })
        .returning({ id: webhookEvents.id });

      expect(first).toHaveLength(1);
      expect(duplicate).toHaveLength(0);
    } finally {
      await db.delete(accounts).where(eq(accounts.id, account.id));
    }
  });

  it("supports keyset cursor pagination and FOR UPDATE SKIP LOCKED outbox claims", async () => {
    const [account] = await db
      .insert(accounts)
      .values({ name: "PG Cursor Account", slug: `pg-cursor-${Date.now()}` })
      .returning();
    if (!account) throw new Error("Failed to insert test account");

    try {
      const [integration] = await db
        .insert(integrations)
        .values({
          accountId: account.id,
          name: "PG Cursor Int",
          type: "MARKETPLACE",
          provider: "ALLEGRO",
          encryptedCredentials: { ciphertext: "a", iv: "b", tag: "c" },
        })
        .returning();
      if (!integration) throw new Error("Failed to insert test integration");

      await db.insert(orders).values([
        {
          accountId: account.id,
          integrationId: integration.id,
          externalOrderId: "ext-1",
          customerName: "A",
          customerEmail: "a@example.test",
          deliveryAddress: {
            name: "A",
            street: "S",
            buildingNumber: "1",
            postalCode: "00-001",
            city: "W",
            countryCode: "PL",
          },
          totalGross: "10.00",
        },
        {
          accountId: account.id,
          integrationId: integration.id,
          externalOrderId: "ext-2",
          customerName: "B",
          customerEmail: "b@example.test",
          deliveryAddress: {
            name: "B",
            street: "S",
            buildingNumber: "2",
            postalCode: "00-001",
            city: "W",
            countryCode: "PL",
          },
          totalGross: "20.00",
        },
      ]);

      // Keep microseconds for ties. Both rows use the same transaction timestamp.
      const page1 = await db
        .select({
          id: orders.id,
          orderNumber: orders.orderNumber,
          cursorTime: sql<string>`to_char(${orders.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(orders)
        .where(eq(orders.accountId, account.id))
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(1);

      expect(page1).toHaveLength(1);
      const firstOrder = page1[0];
      if (!firstOrder) throw new Error("Expected first order");

      const page2 = await db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.accountId, account.id),
            or(
              sql`${orders.createdAt} < ${firstOrder.cursorTime}::timestamptz`,
              and(
                sql`${orders.createdAt} = ${firstOrder.cursorTime}::timestamptz`,
                lt(orders.id, firstOrder.id),
              ),
            ),
          ),
        )
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(1);

      expect(page2).toHaveLength(1);
      expect(page2[0]?.id).not.toBe(firstOrder.id);
      expect(firstOrder.orderNumber).toBeGreaterThanOrEqual(10001);
      expect(page2[0]?.orderNumber).toBeGreaterThanOrEqual(10001);
      expect(page2[0]?.orderNumber).not.toBe(firstOrder.orderNumber);

      const [outbox] = await db
        .insert(outboxEvents)
        .values({
          accountId: account.id,
          eventType: "orderStatusChanged",
          aggregateType: "order",
          aggregateId: firstOrder.id,
          payload: { orderId: firstOrder.id },
        })
        .returning();
      if (!outbox) throw new Error("Failed to insert outbox event");

      const claimed = await db.transaction(async (tx) => {
        return tx.execute(sql`
            SELECT id FROM outbox_events
            WHERE id = ${outbox.id} AND status = 'PENDING'
            FOR UPDATE SKIP LOCKED
          `);
      });
      expect(claimed).toHaveLength(1);
    } finally {
      await db.delete(accounts).where(eq(accounts.id, account.id));
    }
  });
});
