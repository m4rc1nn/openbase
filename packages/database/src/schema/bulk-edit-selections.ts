import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { BULK_EDIT_ENTITY_TYPES } from "@openbase/contracts";
import { accounts } from "./accounts";
import { users } from "./users";
import { generateUuidV7 } from "../uuid";

export { BULK_EDIT_ENTITY_TYPES };
export type BulkEditEntityTypeDb = (typeof BULK_EDIT_ENTITY_TYPES)[number];

export const bulkEditSelections = pgTable(
  "bulk_edit_selections",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    entityType: text("entity_type", { enum: BULK_EDIT_ENTITY_TYPES }).notNull(),
    entityIds: jsonb("entity_ids").$type<string[]>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("bulk_edit_selections_account_expires_idx").on(
      table.accountId,
      table.expiresAt,
    ),
  ],
);
