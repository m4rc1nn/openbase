import { sql } from "drizzle-orm";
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
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  type Address,
  type OrderMetadata,
} from "@openbase/contracts";
import { generateUuidV7 } from "../uuid";

export { ORDER_STATUSES, PAYMENT_STATUSES };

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
    externalOrderId: text("external_order_id").notNull(),
    status: text("status", { enum: ORDER_STATUSES }).default("NEW").notNull(),
    paymentStatus: text("payment_status", { enum: PAYMENT_STATUSES })
      .default("UNPAID")
      .notNull(),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email").notNull(),
    customerPhone: text("customer_phone"),
    buyerLogin: text("buyer_login"),
    deliveryMethod: text("delivery_method"),
    dispatchDeadline: timestamp("dispatch_deadline", { withTimezone: true }),
    deliveryAddress: jsonb("delivery_address").$type<Address>().notNull(),
    invoiceAddress: jsonb("invoice_address").$type<Address>(),
    pickupPointId: text("pickup_point_id"),
    totalGross: numeric("total_gross", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").default("PLN").notNull(),
    metadata: jsonb("metadata").$type<OrderMetadata>().default({}).notNull(),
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
    uniqueIndex("orders_account_id_id_uidx").on(table.accountId, table.id),
    uniqueIndex("orders_integration_external_id_uidx").on(
      table.integrationId,
      table.externalOrderId,
    ),
    index("orders_account_status_idx").on(table.accountId, table.status),
    index("orders_account_dispatch_deadline_idx").on(
      table.accountId,
      table.dispatchDeadline,
    ),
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
