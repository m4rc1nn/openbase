import { sql } from "drizzle-orm";
import {
  pgTable,
  pgSequence,
  bigint,
  text,
  timestamp,
  uuid,
  numeric,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import type { Address } from "@openbase/contracts";
import { generateUuidV7 } from "../uuid";

export const ORDER_STATUSES = [
  "NEW",
  "PAID",
  "PACKED",
  "DISPATCHED",
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
] as const;

export const PAYMENT_STATUSES = [
  "UNPAID",
  "PAID",
  "CASH_ON_DELIVERY",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
] as const;

export const orderNumberSequence = pgSequence("order_number_seq", {
  startWith: 10001,
});

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "restrict" }),
    orderNumber: bigint("order_number", { mode: "number" }).default(
      sql`nextval('order_number_seq')`,
    ),
    externalOrderId: text("external_order_id").notNull(),
    status: text("status", { enum: ORDER_STATUSES }).default("NEW").notNull(),
    paymentStatus: text("payment_status", { enum: PAYMENT_STATUSES })
      .default("UNPAID")
      .notNull(),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email").notNull(),
    customerPhone: text("customer_phone"),
    deliveryAddress: jsonb("delivery_address").$type<Address>().notNull(),
    invoiceAddress: jsonb("invoice_address").$type<Address>(),
    pickupPointId: text("pickup_point_id"),
    totalGross: numeric("total_gross", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").default("PLN").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    externalCreatedAt: timestamp("external_created_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("orders_number_uidx").on(table.orderNumber).concurrently(),
    uniqueIndex("orders_account_id_id_uidx").on(table.accountId, table.id),
    uniqueIndex("orders_integration_external_id_uidx").on(
      table.integrationId,
      table.externalOrderId,
    ),
    index("orders_account_status_idx").on(table.accountId, table.status),
    index("orders_account_created_id_idx").on(
      table.accountId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("orders_account_effective_created_id_idx").on(
      table.accountId,
      sql`(COALESCE(${table.externalCreatedAt}, ${table.createdAt})) DESC`,
      table.id.desc(),
    ),
    index("orders_created_at_idx").on(table.createdAt),
    index("orders_customer_email_idx").on(table.customerEmail),
  ],
);
