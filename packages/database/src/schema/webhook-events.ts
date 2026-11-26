import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { integrations } from "./integrations";
import { generateUuidV7 } from "../uuid";

export const WEBHOOK_STATUSES = [
  "PENDING",
  "PROCESSED",
  "FAILED",
  "IGNORED",
] as const;

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    source: text("source").notNull(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    externalEventId: text("external_event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: WEBHOOK_STATUSES })
      .default("PENDING")
      .notNull(),
    attempts: integer("attempts").default(0).notNull(),
    lastError: text("last_error"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("webhook_events_source_integration_event_uidx").on(
      table.source,
      table.integrationId,
      table.externalEventId,
    ),
    index("webhook_events_integration_idx").on(table.integrationId),
    index("webhook_events_status_idx").on(table.status),
    index("webhook_events_created_at_idx").on(table.createdAt),
  ],
);
