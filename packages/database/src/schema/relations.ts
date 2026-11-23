import { relations } from "drizzle-orm";
import { accounts } from "./accounts.js";
import { integrations } from "./integrations.js";
import { orders } from "./orders.js";
import { orderItems } from "./order-items.js";
import { auditLogs } from "./audit-logs.js";

export const accountsRelations = relations(accounts, ({ many }) => ({
  integrations: many(integrations),
  orders: many(orders),
  auditLogs: many(auditLogs),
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
