import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts.js";

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    actorId: text("actor_id").notNull(),
    actorType: text("actor_type").notNull(), // "USER", "SYSTEM", "WORKFLOW", "WEBHOOK"
    action: text("action").notNull(), // e.g. "ORDER_STATUS_CHANGED", "LABEL_GENERATED"
    resource: text("resource").notNull(), // e.g. "orders", "integrations"
    resourceId: text("resource_id").notNull(),
    changes: jsonb("changes").default({}).notNull(),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_logs_account_idx").on(table.accountId),
    index("audit_logs_resource_idx").on(table.resource, table.resourceId),
    index("audit_logs_created_at_idx").on(table.createdAt),
  ],
);
