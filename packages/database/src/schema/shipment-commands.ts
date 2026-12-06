import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { integrations } from "./integrations";
import { orders } from "./orders";
import { generateUuidV7 } from "../uuid";

export const SHIPMENT_COMMAND_STATUSES = [
  "PENDING",
  "IN_PROGRESS",
  "SUCCESS",
  "ERROR",
  "CANCELLED",
] as const;

export const shipmentCommands = pgTable(
  "shipment_commands",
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
    dispatchIdempotencyKey: text("dispatch_idempotency_key").notNull(),
    packageIndex: integer("package_index").notNull(),
    commandId: text("command_id").notNull(),
    status: text("status", { enum: SHIPMENT_COMMAND_STATUSES })
      .default("PENDING")
      .notNull(),
    externalShipmentId: text("external_shipment_id"),
    carrierId: text("carrier_id"),
    trackingNumbers: jsonb("tracking_numbers")
      .$type<string[]>()
      .default([])
      .notNull(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("shipment_commands_account_dispatch_pkg_uidx").on(
      table.accountId,
      table.dispatchIdempotencyKey,
      table.packageIndex,
    ),
    uniqueIndex("shipment_commands_account_command_uidx").on(
      table.accountId,
      table.commandId,
    ),
    index("shipment_commands_order_idx").on(table.orderId),
  ],
);
