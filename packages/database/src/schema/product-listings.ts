import {
  pgTable,
  text,
  timestamp,
  uuid,
  boolean,
  integer,
  index,
  uniqueIndex,
  foreignKey,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { productVariants } from "./products";
import { integrations } from "./integrations";
import { generateUuidV7 } from "../uuid";

export const productListings = pgTable(
  "product_listings",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    integrationId: uuid("integration_id").notNull(),
    externalOfferId: text("external_offer_id").notNull(),
    externalSku: text("external_sku"),
    syncStockEnabled: boolean("sync_stock_enabled").default(true).notNull(),
    maxPublishedStock: integer("max_published_stock"),
    requestedVersion: integer("requested_version").default(0).notNull(),
    lastSyncedVersion: integer("last_synced_version").default(-1).notNull(),
    lastSyncedStock: integer("last_synced_stock"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncError: text("last_sync_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "product_listings_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "product_listings_integration_fk",
      columns: [table.accountId, table.integrationId],
      foreignColumns: [integrations.accountId, integrations.id],
    }).onDelete("restrict"),
    uniqueIndex("product_listings_account_id_uidx").on(
      table.accountId,
      table.id,
    ),
    uniqueIndex("product_listings_integration_offer_uidx").on(
      table.integrationId,
      table.externalOfferId,
    ),
    index("product_listings_account_int_var_sync_idx").on(
      table.accountId,
      table.integrationId,
      table.variantId,
      table.syncStockEnabled,
    ),
  ],
);
