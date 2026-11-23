import {
  pgTable,
  text,
  timestamp,
  uuid,
  numeric,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts.js";
import { integrations } from "./integrations.js";

export const orderStatusEnum = [
  "NEW",
  "PAID",
  "PACKED",
  "DISPATCHED",
  "CANCELLED",
  "RETURNED",
] as const;

export const paymentStatusEnum = [
  "UNPAID",
  "PAID",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
] as const;

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "restrict" }),
    externalOrderId: text("external_order_id").notNull(),
    status: text("status", { enum: orderStatusEnum }).default("NEW").notNull(),
    paymentStatus: text("payment_status", { enum: paymentStatusEnum })
      .default("UNPAID")
      .notNull(),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email").notNull(),
    customerPhone: text("customer_phone"),
    deliveryAddress: jsonb("delivery_address").notNull(),
    invoiceAddress: jsonb("invoice_address"),
    pickupPointId: text("pickup_point_id"),
    totalGross: numeric("total_gross", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").default("PLN").notNull(),
    metadata: jsonb("metadata").default({}).notNull(),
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
    uniqueIndex("orders_integration_external_id_uidx").on(
      table.integrationId,
      table.externalOrderId,
    ),
    index("orders_account_status_idx").on(table.accountId, table.status),
    index("orders_created_at_idx").on(table.createdAt),
    index("orders_customer_email_idx").on(table.customerEmail),
  ],
);
