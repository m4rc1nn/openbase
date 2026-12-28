import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { PASSWORD_RESET_PURPOSES } from "@openbase/contracts";
import { accounts } from "./accounts";
import { users } from "./users";
import { generateUuidV7 } from "../uuid";

export { PASSWORD_RESET_PURPOSES };
export type PasswordResetPurposeDb = (typeof PASSWORD_RESET_PURPOSES)[number];

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    purpose: text("purpose", { enum: PASSWORD_RESET_PURPOSES }).notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("password_reset_tokens_token_hash_uidx").on(table.tokenHash),
    index("password_reset_tokens_user_used_idx").on(table.userId, table.usedAt),
    index("password_reset_tokens_expires_at_idx").on(table.expiresAt),
  ],
);
