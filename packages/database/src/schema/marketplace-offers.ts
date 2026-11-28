import {
  pgTable,
  text,
  timestamp,
  uuid,
  numeric,
  integer,
  jsonb,
  index,
  uniqueIndex,
  foreignKey,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import { generateUuidV7 } from "../uuid";

export const marketplaceOffers = pgTable(
  "marketplace_offers",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id").notNull(),
    externalOfferId: text("external_offer_id").notNull(),
    name: text("name").notNull(),
    externalSku: text("external_sku"),
    ean: text("ean"),
    priceGross: numeric("price_gross", { precision: 12, scale: 2 })
      .default("0.00")
      .notNull(),
    currency: text("currency").default("PLN").notNull(),
    availableStock: integer("available_stock").default(0).notNull(),
    publicationStatus: text("publication_status").default("ACTIVE").notNull(),
    rawData: jsonb("raw_data")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "marketplace_offers_integration_fk",
      columns: [table.accountId, table.integrationId],
      foreignColumns: [integrations.accountId, integrations.id],
    }).onDelete("cascade"),
    uniqueIndex("marketplace_offers_integration_offer_uidx").on(
      table.integrationId,
      table.externalOfferId,
    ),
    index("marketplace_offers_account_integration_idx").on(
      table.accountId,
      table.integrationId,
      table.updatedAt.desc(),
    ),
    index("marketplace_offers_account_sku_idx").on(
      table.accountId,
      table.externalSku,
    ),
    index("marketplace_offers_account_ean_idx").on(table.accountId, table.ean),
  ],
);
