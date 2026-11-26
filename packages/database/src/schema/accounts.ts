import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";

export const accounts = pgTable("accounts", {
  id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});
