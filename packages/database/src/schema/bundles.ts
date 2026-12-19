import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { productVariants } from "./products";
import { generateUuidV7 } from "../uuid";

export const productBundleComponents = pgTable(
  "product_bundle_components",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    bundleVariantId: uuid("bundle_variant_id").notNull(),
    componentVariantId: uuid("component_variant_id").notNull(),
    quantity: integer("quantity").notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "product_bundle_components_bundle_fk",
      columns: [table.accountId, table.bundleVariantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "product_bundle_components_component_fk",
      columns: [table.accountId, table.componentVariantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    uniqueIndex("product_bundle_components_bundle_component_uidx").on(
      table.accountId,
      table.bundleVariantId,
      table.componentVariantId,
    ),
    index("product_bundle_components_component_idx").on(
      table.accountId,
      table.componentVariantId,
    ),
    index("product_bundle_components_bundle_idx").on(
      table.accountId,
      table.bundleVariantId,
      table.sortOrder,
    ),
    check(
      "product_bundle_components_quantity_pos_chk",
      sql`${table.quantity} > 0`,
    ),
    check(
      "product_bundle_components_no_self_ref_chk",
      sql`${table.bundleVariantId} <> ${table.componentVariantId}`,
    ),
  ],
);
