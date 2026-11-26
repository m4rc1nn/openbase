import { relations } from "drizzle-orm";
import { accounts } from "./accounts";
import { apiKeys } from "./api-keys";
import { integrations } from "./integrations";
import { orders } from "./orders";
import { orderItems } from "./order-items";
import { shipments } from "./shipments";
import { auditLogs } from "./audit-logs";
import { outboxEvents } from "./outbox-events";
import { orderStatusHistory } from "./order-status-history";

export const accountsRelations = relations(accounts, ({ many }) => ({
  apiKeys: many(apiKeys),
  integrations: many(integrations),
  orders: many(orders),
  auditLogs: many(auditLogs),
  outboxEvents: many(outboxEvents),
  orderStatusHistory: many(orderStatusHistory),
}));

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  account: one(accounts, {
    fields: [apiKeys.accountId],
    references: [accounts.id],
  }),
}));

export const integrationsRelations = relations(
  integrations,
  ({ one, many }) => ({
    account: one(accounts, {
      fields: [integrations.accountId],
      references: [accounts.id],
    }),
    orders: many(orders),
  }),
);

export const ordersRelations = relations(orders, ({ one, many }) => ({
  account: one(accounts, {
    fields: [orders.accountId],
    references: [accounts.id],
  }),
  integration: one(integrations, {
    fields: [orders.integrationId],
    references: [integrations.id],
  }),
  items: many(orderItems),
  shipments: many(shipments),
  statusHistory: many(orderStatusHistory),
}));

export const shipmentsRelations = relations(shipments, ({ one }) => ({
  account: one(accounts, {
    fields: [shipments.accountId],
    references: [accounts.id],
  }),
  order: one(orders, {
    fields: [shipments.orderId],
    references: [orders.id],
  }),
  integration: one(integrations, {
    fields: [shipments.integrationId],
    references: [integrations.id],
  }),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  account: one(accounts, {
    fields: [auditLogs.accountId],
    references: [accounts.id],
  }),
}));

export const outboxEventsRelations = relations(outboxEvents, ({ one }) => ({
  account: one(accounts, {
    fields: [outboxEvents.accountId],
    references: [accounts.id],
  }),
}));

export const orderStatusHistoryRelations = relations(
  orderStatusHistory,
  ({ one }) => ({
    order: one(orders, {
      fields: [orderStatusHistory.orderId],
      references: [orders.id],
    }),
    account: one(accounts, {
      fields: [orderStatusHistory.accountId],
      references: [accounts.id],
    }),
  }),
);
