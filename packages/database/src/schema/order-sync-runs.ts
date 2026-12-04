import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uuid,
  integer,
  index,
  uniqueIndex,
  foreignKey,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import { outboxEvents } from "./outbox-events";
import { generateUuidV7 } from "../uuid";

export const ORDER_SYNC_RUN_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
] as const;
export type OrderSyncRunStatusDb = (typeof ORDER_SYNC_RUN_STATUSES)[number];

export const ORDER_SYNC_TRIGGER_SOURCES = [
  "MANUAL",
  "INITIAL",
  "SCHEDULED",
] as const;
export type OrderSyncTriggerSourceDb =
  (typeof ORDER_SYNC_TRIGGER_SOURCES)[number];

export const orderSyncRuns = pgTable(
  "order_sync_runs",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id").notNull(),
    outboxEventId: uuid("outbox_event_id").references(() => outboxEvents.id, {
      onDelete: "set null",
    }),
    workflowId: text("workflow_id"),
    triggerSource: text("trigger_source", {
      enum: ORDER_SYNC_TRIGGER_SOURCES,
    })
      .default("MANUAL")
      .notNull(),
    status: text("status", { enum: ORDER_SYNC_RUN_STATUSES })
      .default("PENDING")
      .notNull(),
    fetchedCount: integer("fetched_count").default(0).notNull(),
    persistedCount: integer("persisted_count").default(0).notNull(),
    pagesProcessed: integer("pages_processed").default(0).notNull(),
    lastProcessedCursor: text("last_processed_cursor"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "order_sync_runs_integration_fk",
      columns: [table.accountId, table.integrationId],
      foreignColumns: [integrations.accountId, integrations.id],
    }).onDelete("cascade"),
    uniqueIndex("order_sync_runs_active_integration_uidx")
      .on(table.accountId, table.integrationId)
      .where(sql`${table.status} IN ('PENDING', 'RUNNING')`),
    index("order_sync_runs_account_integration_created_idx").on(
      table.accountId,
      table.integrationId,
      table.createdAt.desc(),
    ),
    index("order_sync_runs_outbox_event_idx").on(table.outboxEventId),
  ],
);
