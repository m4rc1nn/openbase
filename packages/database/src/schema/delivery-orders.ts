import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  check,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { productVariants } from "./products";
import { generateUuidV7 } from "../uuid";

export const deliveryOrders = pgTable(
  "delivery_orders",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    supplierName: text("supplier_name"),
    expectedAt: timestamp("expected_at", { withTimezone: true }),
    notes: text("notes"),
    status: text("status", { enum: ["OPEN", "PARTIALLY_RECEIVED", "RECEIVED"] })
      .default("OPEN")
      .notNull(),
    createdByUserId: text("created_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("delivery_orders_account_id_uidx").on(
      table.accountId,
      table.id,
    ),
    uniqueIndex("delivery_orders_account_number_active_uidx")
      .on(table.accountId, table.number)
      .where(sql`${table.deletedAt} IS NULL`),
    index("delivery_orders_account_created_idx")
      .on(table.accountId, table.createdAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const deliveryOrderItems = pgTable(
  "delivery_order_items",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    deliveryOrderId: uuid("delivery_order_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    quantity: integer("quantity").notNull(),
    receivedQuantity: integer("received_quantity").default(0).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "delivery_order_items_order_fk",
      columns: [table.accountId, table.deliveryOrderId],
      foreignColumns: [deliveryOrders.accountId, deliveryOrders.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "delivery_order_items_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    check("delivery_order_items_quantity_pos_chk", sql`${table.quantity} > 0`),
    index("delivery_order_items_order_sort_idx").on(
      table.accountId,
      table.deliveryOrderId,
      table.sortOrder,
    ),
    uniqueIndex("delivery_order_items_account_id_uidx").on(
      table.accountId,
      table.id,
    ),
    check(
      "delivery_order_items_received_qty_chk",
      sql`${table.receivedQuantity} >= 0 AND ${table.receivedQuantity} <= ${table.quantity}`,
    ),
  ],
);
