import { sql } from "drizzle-orm";
import {
  boolean,
  pgTable,
  text,
  timestamp,
  uuid,
  numeric,
  integer,
  jsonb,
  index,
  uniqueIndex,
  check,
  foreignKey,
} from "drizzle-orm/pg-core";
import {
  PRODUCT_STATUSES,
  PRODUCT_VARIANT_KINDS,
  type BulkEditOffersResponse,
  type BulkEditProductsResponse,
  type BulkEditSetsResponse,
  type ProductMetadata,
  type VariantAttributes,
} from "@openbase/contracts";
import { accounts } from "./accounts";
import { generateUuidV7 } from "../uuid";

export { PRODUCT_STATUSES, PRODUCT_VARIANT_KINDS };
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export type ProductVariantKind = (typeof PRODUCT_VARIANT_KINDS)[number];

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category"),
    imageUrl: text("image_url"),
    status: text("status", { enum: PRODUCT_STATUSES })
      .default("ACTIVE")
      .notNull(),
    metadata: jsonb("metadata").$type<ProductMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("products_account_id_id_uidx").on(table.accountId, table.id),
    index("products_account_created_id_idx").on(
      table.accountId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("products_account_status_idx").on(table.accountId, table.status),
  ],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull(),
    kind: text("kind", { enum: PRODUCT_VARIANT_KINDS })
      .default("STANDARD")
      .notNull(),
    sku: text("sku").notNull(),
    skuGenerated: boolean("sku_generated").default(false).notNull(),
    externalSku: text("external_sku"),
    ean: text("ean"),
    name: text("name").notNull(),
    imageUrl: text("image_url"),
    priceGross: numeric("price_gross", { precision: 12, scale: 2 })
      .default("0.00")
      .notNull(),
    purchasePriceGross: numeric("purchase_price_gross", {
      precision: 12,
      scale: 2,
    }),
    currency: text("currency").default("PLN").notNull(),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
    weightGrams: integer("weight_grams"),
    lengthMm: integer("length_mm"),
    widthMm: integer("width_mm"),
    heightMm: integer("height_mm"),
    attributes: jsonb("attributes")
      .$type<VariantAttributes>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "product_variants_account_product_fk",
      columns: [table.accountId, table.productId],
      foreignColumns: [products.accountId, products.id],
    }).onDelete("restrict"),
    uniqueIndex("product_variants_account_id_id_uidx").on(
      table.accountId,
      table.id,
    ),
    uniqueIndex("product_variants_account_sku_uidx")
      .on(table.accountId, table.sku)
      .where(sql`${table.deletedAt} IS NULL`),
    index("product_variants_account_ean_idx")
      .on(table.accountId, table.ean)
      .where(sql`${table.deletedAt} IS NULL`),
    index("product_variants_product_idx").on(table.productId),
    check(
      "product_variants_kind_chk",
      sql`${table.kind} IN ('STANDARD', 'BUNDLE')`,
    ),
  ],
);

export const productBulkEdits = pgTable(
  "product_bulk_edits",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    responsePayload: jsonb("response_payload")
      .$type<
        BulkEditProductsResponse | BulkEditSetsResponse | BulkEditOffersResponse
      >()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("product_bulk_edits_account_idempotency_uidx").on(
      table.accountId,
      table.idempotencyKey,
    ),
  ],
);
