import {
  pgTable,
  text,
  timestamp,
  uuid,
  integer,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import { orders } from "./orders";
import { generateUuidV7 } from "../uuid";

export const SHIPMENT_STATUSES = [
  "CREATED",
  "CANCELLED",
  "IN_TRANSIT",
  "DELIVERED",
] as const;

export const LABEL_FORMATS = ["PDF", "ZPL", "EPL"] as const;

export const shipments = pgTable(
  "shipments",
  {
    id: uuid("id").defaultRandom().$defaultFn(generateUuidV7).primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "restrict" }),
    idempotencyKey: text("idempotency_key").notNull(),
    carrier: text("carrier").notNull(),
    externalShipmentId: text("external_shipment_id").notNull(),
    trackingNumber: text("tracking_number").notNull(),
    trackingUrl: text("tracking_url"),
    status: text("status", { enum: SHIPMENT_STATUSES })
      .default("CREATED")
      .notNull(),
    labelObjectKey: text("label_object_key"),
    labelFormat: text("label_format", { enum: LABEL_FORMATS }),
    labelSizeBytes: integer("label_size_bytes"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("shipments_account_idempotency_uidx").on(
      table.accountId,
      table.idempotencyKey,
    ),
    index("shipments_account_idx").on(table.accountId),
    index("shipments_order_idx").on(table.orderId),
    index("shipments_tracking_idx").on(table.trackingNumber),
  ],
);
