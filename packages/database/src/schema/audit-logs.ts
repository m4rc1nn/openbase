import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { generateUuidV7 } from "../uuid";

export const AUDIT_ACTOR_TYPES = [
  "USER",
  "SYSTEM",
  "WORKFLOW",
  "WEBHOOK",
] as const;

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    actorId: text("actor_id").notNull(),
    actorType: text("actor_type", { enum: AUDIT_ACTOR_TYPES }).notNull(),
    action: text("action").notNull(),
    resource: text("resource").notNull(),
    resourceId: text("resource_id").notNull(),
    changes: jsonb("changes")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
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
