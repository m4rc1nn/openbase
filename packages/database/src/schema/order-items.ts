import {
  pgTable,
  text,
  timestamp,
  uuid,
  numeric,
  integer,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { OrderItemMetadata } from "@openbase/contracts";
import { orders } from "./orders";
import { generateUuidV7 } from "../uuid";

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    ean: text("ean"),
    name: text("name").notNull(),
    imageUrl: text("image_url"),
    quantity: integer("quantity").notNull(),
    unitPriceGross: numeric("unit_price_gross", {
      precision: 12,
      scale: 2,
    }).notNull(),
    unitPurchasePriceGross: numeric("unit_purchase_price_gross", {
      precision: 12,
      scale: 2,
    }),
    unitPurchasePriceCurrency: text("unit_purchase_price_currency"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 })
      .default("23.00")
      .notNull(),
    metadata: jsonb("metadata")
      .$type<OrderItemMetadata>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("order_items_order_id_id_uidx").on(table.orderId, table.id),
    index("order_items_order_id_idx").on(table.orderId),
    index("order_items_sku_idx").on(table.sku),
    index("order_items_ean_idx").on(table.ean),
  ],
);
