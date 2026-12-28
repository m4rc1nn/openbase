import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uuid,
  index,
  check,
} from "drizzle-orm/pg-core";
import { AUDIT_ACTOR_TYPES, ORDER_STATUSES } from "@openbase/contracts";
import { accounts } from "./accounts";
import { orders } from "./orders";
import { generateUuidV7 } from "../uuid";

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    previousStatus: text("previous_status", { enum: ORDER_STATUSES }).notNull(),
    newStatus: text("new_status", { enum: ORDER_STATUSES }).notNull(),
    actorId: text("actor_id").notNull(),
    actorType: text("actor_type", { enum: AUDIT_ACTOR_TYPES }).notNull(),
    reason: text("reason"),
    correlationId: text("correlation_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("order_status_history_order_idx").on(table.orderId),
    index("order_status_history_account_idx").on(table.accountId),
    index("order_status_history_created_at_idx").on(table.createdAt),
    check(
      "order_status_history_actor_type_chk",
      sql`${table.actorType} IN ('USER', 'API_KEY', 'SYSTEM', 'WORKFLOW', 'WEBHOOK')`,
    ),
  ],
);
