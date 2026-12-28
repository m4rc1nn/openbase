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
import {
  OUTBOX_EVENT_TYPES,
  OUTBOX_STATUSES,
  type OutboxEventPayload,
  type OutboxStatus,
} from "@openbase/contracts";
import { accounts } from "./accounts";
import { generateUuidV7 } from "../uuid";

export { OUTBOX_STATUSES, type OutboxStatus };

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id").references(() => accounts.id, {
      onDelete: "cascade",
    }),
    eventType: text("event_type", { enum: OUTBOX_EVENT_TYPES }).notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    payload: jsonb("payload").$type<OutboxEventPayload>().notNull(),
    status: text("status", { enum: OUTBOX_STATUSES })
      .default("PENDING")
      .notNull(),
    retryCount: integer("retry_count").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(5).notNull(),
    deduplicationKey: text("deduplication_key"),
    lockedBy: text("locked_by"),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    index("outbox_events_status_next_attempt_idx").on(
      table.status,
      table.nextAttemptAt,
    ),
    index("outbox_events_account_idx").on(table.accountId),
    index("outbox_events_aggregate_idx").on(
      table.aggregateType,
      table.aggregateId,
    ),
    uniqueIndex("outbox_events_dedup_uidx").on(table.deduplicationKey),
  ],
);
