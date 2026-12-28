import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  date,
  uuid,
  integer,
  numeric,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import { DELIVERY_STATUSES } from "@openbase/contracts";
import { accounts } from "./accounts";
import { users } from "./users";
import { productVariants } from "./products";
import { inventoryLots } from "./inventory";
import { generateUuidV7 } from "../uuid";

export { DELIVERY_STATUSES };
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    status: text("status", { enum: DELIVERY_STATUSES })
      .default("RECEIVED")
      .notNull(),
    number: text("number").notNull(),
    plannedNumber: text("planned_number"),
    supplierName: text("supplier_name"),
    externalDocumentNumber: text("external_document_number"),
    plannedAt: timestamp("planned_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    notes: text("notes"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    receiveIdempotencyKey: text("receive_idempotency_key"),
    receiveRequestHash: text("receive_request_hash"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("deliveries_account_id_uidx").on(table.accountId, table.id),
    uniqueIndex("deliveries_account_number_active_uidx")
      .on(table.accountId, table.number)
      .where(sql`${table.deletedAt} IS NULL`),
    uniqueIndex("deliveries_account_idempotency_uidx")
      .on(table.accountId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    uniqueIndex("deliveries_account_receive_idempotency_uidx")
      .on(table.accountId, table.receiveIdempotencyKey)
      .where(sql`${table.receiveIdempotencyKey} IS NOT NULL`),
    index("deliveries_account_status_effective_idx")
      .on(
        table.accountId,
        table.status,
        sql`(COALESCE(${table.receivedAt}, ${table.plannedAt}, ${table.createdAt})) DESC`,
        table.id.desc(),
      )
      .where(sql`${table.deletedAt} IS NULL`),
    check(
      "deliveries_status_chk",
      sql`${table.status} IN ('DRAFT', 'RECEIVED')`,
    ),
    index("deliveries_account_received_idx")
      .on(table.accountId, table.receivedAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} IS NULL`),
    index("deliveries_account_supplier_idx")
      .on(table.accountId, table.supplierName)
      .where(
        sql`${table.deletedAt} IS NULL AND ${table.supplierName} IS NOT NULL`,
      ),
  ],
);

export const deliveryItems = pgTable(
  "delivery_items",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    deliveryId: uuid("delivery_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    lotId: uuid("lot_id").references(() => inventoryLots.id, {
      onDelete: "set null",
    }),
    quantity: integer("quantity").notNull(),
    expiresAt: date("expires_at"),
    unitPurchasePriceGross: numeric("unit_purchase_price_gross", {
      precision: 12,
      scale: 2,
    }),
    currency: text("currency").default("PLN").notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "delivery_items_delivery_fk",
      columns: [table.accountId, table.deliveryId],
      foreignColumns: [deliveries.accountId, deliveries.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "delivery_items_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    check("delivery_items_quantity_pos_chk", sql`${table.quantity} > 0`),
    index("delivery_items_delivery_sort_idx").on(
      table.accountId,
      table.deliveryId,
      table.sortOrder,
    ),
    index("delivery_items_account_variant_idx").on(
      table.accountId,
      table.variantId,
    ),
    uniqueIndex("delivery_items_account_lot_uidx")
      .on(table.accountId, table.lotId)
      .where(sql`${table.lotId} IS NOT NULL`),
  ],
);
