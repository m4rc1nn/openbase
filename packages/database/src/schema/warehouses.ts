import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uuid,
  boolean,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Address } from "@openbase/contracts";
import { accounts } from "./accounts";
import { generateUuidV7 } from "../uuid";

export const warehouses = pgTable(
  "warehouses",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    address: jsonb("address").$type<Address>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("warehouses_account_id_id_uidx").on(table.accountId, table.id),
    uniqueIndex("warehouses_account_code_uidx").on(table.accountId, table.code),
    uniqueIndex("warehouses_account_default_uidx")
      .on(table.accountId)
      .where(sql`${table.isDefault} = true AND ${table.deletedAt} IS NULL`),
    index("warehouses_account_active_idx").on(table.accountId, table.isActive),
  ],
);
