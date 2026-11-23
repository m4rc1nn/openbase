import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts.js";

export const INTEGRATION_TYPES = ["MARKETPLACE", "COURIER", "INVOICE"] as const;
export const INTEGRATION_STATUSES = ["ACTIVE", "INACTIVE", "ERROR"] as const;

export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type", { enum: INTEGRATION_TYPES }).notNull(),
    // Open provider identifier (e.g. "ALLEGRO", "INPOST", or any custom plugin slug)
    provider: text("provider").notNull(),
    status: text("status", { enum: INTEGRATION_STATUSES })
      .default("ACTIVE")
      .notNull(),
    // AES-256-GCM envelope encryption metadata
    encryptedCredentials: jsonb("encrypted_credentials").notNull(), // { ciphertext, iv, tag }
    config: jsonb("config").default({}).notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("integrations_account_idx").on(table.accountId),
    index("integrations_provider_idx").on(table.provider),
  ],
);
