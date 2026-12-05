import {
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { generateUuidV7 } from "../uuid";

export const INSTANCE_SETUP_SINGLETON_KEY = "default";

export const instanceSetup = pgTable(
  "instance_setup",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    singletonKey: text("singleton_key")
      .default(INSTANCE_SETUP_SINGLETON_KEY)
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedByUserId: uuid("completed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("instance_setup_singleton_key_uidx").on(table.singletonKey),
  ],
);
