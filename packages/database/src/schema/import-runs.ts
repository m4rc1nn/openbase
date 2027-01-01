import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uuid,
  boolean,
  integer,
  jsonb,
  index,
  uniqueIndex,
  foreignKey,
} from "drizzle-orm/pg-core";
import {
  IMPORT_RUN_STATUSES,
  SKU_MAPPING_POLICIES,
  type ImportRunConflict,
} from "@openbase/contracts";
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import { productVariants } from "./products";
import { productListings } from "./product-listings";
import { generateUuidV7 } from "../uuid";

export { IMPORT_RUN_STATUSES, SKU_MAPPING_POLICIES };
export type ImportRunStatusDb = (typeof IMPORT_RUN_STATUSES)[number];
export type SkuMappingPolicyDb = (typeof SKU_MAPPING_POLICIES)[number];

export const importRuns = pgTable(
  "import_runs",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id").notNull(),
    importInitialStock: boolean("import_initial_stock").default(true).notNull(),
    skuMappingPolicy: text("sku_mapping_policy", {
      enum: SKU_MAPPING_POLICIES,
    })
      .default("GENERATE_INTERNAL")
      .notNull(),
    status: text("status", { enum: IMPORT_RUN_STATUSES })
      .default("PENDING")
      .notNull(),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    totalOffers: integer("total_offers").default(0).notNull(),
    processedOffers: integer("processed_offers").default(0).notNull(),
    createdProducts: integer("created_products").default(0).notNull(),
    createdVariants: integer("created_variants").default(0).notNull(),
    linkedListings: integer("linked_listings").default(0).notNull(),
    skippedOffers: integer("skipped_offers").default(0).notNull(),
    failedOffers: integer("failed_offers").default(0).notNull(),
    conflictCount: integer("conflict_count").default(0).notNull(),
    lastProcessedOffset: integer("last_processed_offset").default(0).notNull(),
    lastProcessedCursor: text("last_processed_cursor"),
    conflicts: jsonb("conflicts")
      .$type<ImportRunConflict[]>()
      .default([])
      .notNull(),
    errorSummary: text("error_summary"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "import_runs_integration_fk",
      columns: [table.accountId, table.integrationId],
      foreignColumns: [integrations.accountId, integrations.id],
    }).onDelete("restrict"),
    uniqueIndex("import_runs_active_integration_uidx")
      .on(table.accountId, table.integrationId)
      .where(sql`${table.status} IN ('PENDING', 'RUNNING')`),
    uniqueIndex("import_runs_account_idempotency_uidx")
      .on(table.accountId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index("import_runs_account_integration_created_idx").on(
      table.accountId,
      table.integrationId,
      table.createdAt.desc(),
    ),
  ],
);

export const importRunOffers = pgTable(
  "import_run_offers",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    importRunId: uuid("import_run_id")
      .notNull()
      .references(() => importRuns.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id").notNull(),
    externalOfferId: text("external_offer_id").notNull(),
    externalSku: text("external_sku"),
    variantId: uuid("variant_id").notNull(),
    listingId: uuid("listing_id").notNull(),
    stockAvailable: integer("stock_available").notNull(),
    wasNewVariant: boolean("was_new_variant").default(false).notNull(),
    wasNewListing: boolean("was_new_listing").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "import_run_offers_integration_fk",
      columns: [table.accountId, table.integrationId],
      foreignColumns: [integrations.accountId, integrations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "import_run_offers_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "import_run_offers_listing_fk",
      columns: [table.accountId, table.listingId],
      foreignColumns: [productListings.accountId, productListings.id],
    }).onDelete("cascade"),
    uniqueIndex("import_run_offers_run_offer_uidx").on(
      table.importRunId,
      table.externalOfferId,
    ),
    index("import_run_offers_run_variant_idx").on(
      table.importRunId,
      table.variantId,
    ),
  ],
);
