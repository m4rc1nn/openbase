import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  index,
  check,
} from "drizzle-orm/pg-core";
import { AUDIT_ACTOR_TYPES } from "@openbase/contracts";
import { accounts } from "./accounts";
import { generateUuidV7 } from "../uuid";

export { AUDIT_ACTOR_TYPES };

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
    check(
      "audit_logs_actor_type_chk",
      sql`${table.actorType} IN ('USER', 'API_KEY', 'SYSTEM', 'WORKFLOW', 'WEBHOOK')`,
    ),
  ],
);
