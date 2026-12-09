import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import type { EncryptedCredentialsDto } from "@openbase/contracts";
import { generateUuidV7 } from "../uuid";

export const INTEGRATION_TYPES = ["MARKETPLACE", "COURIER", "INVOICE"] as const;
export const INTEGRATION_STATUSES = ["ACTIVE", "INACTIVE", "ERROR"] as const;

export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    parentIntegrationId: uuid("parent_integration_id"),
    name: text("name").notNull(),
    type: text("type", { enum: INTEGRATION_TYPES }).notNull(),
    provider: text("provider").notNull(),
    status: text("status", { enum: INTEGRATION_STATUSES })
      .default("ACTIVE")
      .notNull(),
    encryptedCredentials: jsonb("encrypted_credentials")
      .$type<EncryptedCredentialsDto>()
      .notNull(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("integrations_account_id_id_uidx").on(
      table.accountId,
      table.id,
    ),
    foreignKey({
      columns: [table.accountId, table.parentIntegrationId],
      foreignColumns: [table.accountId, table.id],
      name: "integrations_account_parent_fk",
    }).onDelete("restrict"),
    check(
      "integrations_no_self_parent_chk",
      sql`${table.parentIntegrationId} IS NULL OR ${table.parentIntegrationId} <> ${table.id}`,
    ),
    index("integrations_account_idx").on(table.accountId),
    index("integrations_provider_idx").on(table.provider),
    index("integrations_account_parent_idx")
      .on(table.accountId, table.parentIntegrationId)
      .where(sql`${table.parentIntegrationId} IS NOT NULL`),
    uniqueIndex("integrations_active_parent_courier_uidx")
      .on(table.accountId, table.parentIntegrationId)
      .where(
        sql`${table.parentIntegrationId} IS NOT NULL AND ${table.type} = 'COURIER' AND ${table.status} = 'ACTIVE'`,
      ),
  ],
);
