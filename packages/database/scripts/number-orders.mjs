import postgres from "postgres";
import config from "../drizzle.config.ts";

// Drizzle runs migrations inside a transaction. Release its DDL lock before
// numbering historical orders in batches and creating the online index.
const sql = postgres(config.dbCredentials.url, { max: 1 });
try {
  let cursor = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const [batch] = await sql`
      WITH batch AS (
        SELECT id FROM orders WHERE order_number IS NULL AND id >= ${cursor}
        ORDER BY id LIMIT 1000 FOR UPDATE
      ), updated AS (
        UPDATE orders SET order_number = DEFAULT FROM batch
        WHERE orders.id = batch.id AND orders.order_number IS NULL RETURNING orders.id
      )
      SELECT id FROM updated ORDER BY id DESC LIMIT 1
    `;
    if (!batch) break;
    cursor = batch.id;
  }
  await sql`CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS orders_number_uidx ON orders (order_number)`;
  const [index] =
    await sql`SELECT indisvalid FROM pg_index WHERE indexrelid = 'orders_number_uidx'::regclass`;
  if (!index?.indisvalid)
    throw new Error("orders_number_uidx must be rebuilt.");
} finally {
  await sql.end();
}
