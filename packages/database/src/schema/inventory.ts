import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  date,
  uuid,
  integer,
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import type { BulkStockAdjustmentResponse } from "@openbase/contracts";
import { accounts } from "./accounts";
import { productVariants } from "./products";
import { orders } from "./orders";
import { orderItems } from "./order-items";
import { generateUuidV7 } from "../uuid";

export const INVENTORY_MOVEMENT_TYPES = [
  "ADJUSTMENT",
  "RECEIPT",
  "OPENING_BALANCE",
  "RESERVATION",
  "RELEASE",
  "DISPATCH",
  "RETURN",
] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number];

export const INVENTORY_REFERENCE_TYPES = [
  "ORDER",
  "MANUAL",
  "IMPORT",
  "DELIVERY",
] as const;
export type InventoryReferenceType = (typeof INVENTORY_REFERENCE_TYPES)[number];

export const INVENTORY_RESERVATION_STATUSES = [
  "ACTIVE",
  "FULFILLED",
  "RELEASED",
] as const;
export type InventoryReservationStatus =
  (typeof INVENTORY_RESERVATION_STATUSES)[number];

export const variantInventoryRevisions = pgTable(
  "variant_inventory_revisions",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    revision: integer("revision").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "variant_inventory_revisions_pk",
      columns: [table.accountId, table.variantId],
    }),
    foreignKey({
      name: "variant_inventory_revisions_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    check(
      "variant_inventory_revisions_non_negative_chk",
      sql`${table.revision} >= 0`,
    ),
  ],
);

export const inventoryLevels = pgTable(
  "inventory_levels",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    onHand: integer("on_hand").default(0).notNull(),
    reserved: integer("reserved").default(0).notNull(),
    safetyStock: integer("safety_stock").default(0).notNull(),
    stockVersion: integer("stock_version").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "inventory_levels_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    uniqueIndex("inventory_levels_account_variant_uidx").on(
      table.accountId,
      table.variantId,
    ),
    check(
      "inventory_levels_on_hand_non_negative_chk",
      sql`${table.onHand} >= 0`,
    ),
    check(
      "inventory_levels_reserved_non_negative_chk",
      sql`${table.reserved} >= 0`,
    ),
    check(
      "inventory_levels_safety_stock_non_negative_chk",
      sql`${table.safetyStock} >= 0`,
    ),
    check(
      "inventory_levels_stock_version_non_negative_chk",
      sql`${table.stockVersion} >= 0`,
    ),
  ],
);

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    type: text("type", { enum: INVENTORY_MOVEMENT_TYPES }).notNull(),
    deltaOnHand: integer("delta_on_hand").notNull(),
    deltaReserved: integer("delta_reserved").notNull(),
    resultingOnHand: integer("resulting_on_hand").notNull(),
    resultingReserved: integer("resulting_reserved").notNull(),
    resultingStockVersion: integer("resulting_stock_version").notNull(),
    resultingAggregateRevision: integer(
      "resulting_aggregate_revision",
    ).notNull(),
    expiresAt: date("expires_at"),
    reason: text("reason"),
    referenceType: text("reference_type", {
      enum: INVENTORY_REFERENCE_TYPES,
    }).notNull(),
    referenceId: text("reference_id"),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    actorId: text("actor_id").notNull(),
    actorType: text("actor_type").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "inventory_movements_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    uniqueIndex("inventory_movements_account_idempotency_uidx")
      .on(table.accountId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index("inventory_movements_account_variant_created_idx").on(
      table.accountId,
      table.variantId,
      table.createdAt.desc(),
    ),
  ],
);

export const inventoryLots = pgTable(
  "inventory_lots",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    sourceMovementId: uuid("source_movement_id").references(
      () => inventoryMovements.id,
      { onDelete: "set null" },
    ),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: date("expires_at"),
    initialQuantity: integer("initial_quantity").notNull(),
    remainingQuantity: integer("remaining_quantity").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "inventory_lots_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    index("inventory_lots_fifo_active_idx")
      .on(
        table.accountId,
        table.variantId,
        table.receivedAt.asc(),
        table.id.asc(),
      )
      .where(sql`${table.remainingQuantity} > 0`),
    index("inventory_lots_expiry_active_idx")
      .on(table.accountId, table.variantId, table.expiresAt.asc())
      .where(
        sql`${table.remainingQuantity} > 0 AND ${table.expiresAt} IS NOT NULL`,
      ),
    check(
      "inventory_lots_initial_quantity_positive_chk",
      sql`${table.initialQuantity} > 0`,
    ),
    check(
      "inventory_lots_remaining_quantity_bounds_chk",
      sql`${table.remainingQuantity} >= 0 AND ${table.remainingQuantity} <= ${table.initialQuantity}`,
    ),
  ],
);

export const inventoryReservations = pgTable(
  "inventory_reservations",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").notNull(),
    orderItemId: uuid("order_item_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    quantity: integer("quantity").notNull(),
    status: text("status", { enum: INVENTORY_RESERVATION_STATUSES })
      .default("ACTIVE")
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
      name: "inventory_reservations_order_fk",
      columns: [table.accountId, table.orderId],
      foreignColumns: [orders.accountId, orders.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_reservations_order_item_fk",
      columns: [table.orderId, table.orderItemId],
      foreignColumns: [orderItems.orderId, orderItems.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_reservations_variant_fk",
      columns: [table.accountId, table.variantId],
      foreignColumns: [productVariants.accountId, productVariants.id],
    }).onDelete("restrict"),
    uniqueIndex("inventory_reservations_active_item_uidx")
      .on(table.accountId, table.orderItemId, table.variantId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("inventory_reservations_account_order_status_idx").on(
      table.accountId,
      table.orderId,
      table.status,
    ),
    index("inventory_reservations_account_variant_status_idx").on(
      table.accountId,
      table.variantId,
      table.status,
    ),
    check(
      "inventory_reservations_quantity_positive_chk",
      sql`${table.quantity} > 0`,
    ),
  ],
);

export const inventoryBulkAdjustments = pgTable(
  "inventory_bulk_adjustments",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    responsePayload: jsonb("response_payload")
      .$type<BulkStockAdjustmentResponse>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("inventory_bulk_adjustments_account_idempotency_uidx").on(
      table.accountId,
      table.idempotencyKey,
    ),
  ],
);

export const stocktakes = pgTable(
  "stocktakes",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    actor: text("actor").notNull(),
    scope: text("scope", { enum: ["full", "partial"] }).notNull(),
    lines: jsonb("lines")
      .$type<
        Array<{
          id: string;
          name: string;
          sku: string;
          ean: string | null;
          onHand: number;
          version: number;
          count: number | null;
        }>
      >()
      .notNull(),
    revision: integer("revision").default(1).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (t) => [
    index("stocktakes_account_updated_idx").on(t.accountId, t.updatedAt.desc()),
  ],
);
