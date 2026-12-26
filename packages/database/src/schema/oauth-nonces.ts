import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const oauthNonces = pgTable(
  "oauth_nonces",
  {
    nonce: text("nonce").primaryKey(),
    provider: text("provider").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("oauth_nonces_expires_at_idx").on(table.expiresAt)],
);
