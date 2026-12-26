import { relations } from "drizzle-orm";
import { accounts } from "./accounts";
import { users } from "./users";
import { userSessions } from "./user-sessions";
import { passwordResetTokens } from "./password-reset-tokens";
import { instanceSetup } from "./instance-setup";
import { apiKeys } from "./api-keys";
import { integrations } from "./integrations";
import { orders } from "./orders";
import { orderItems } from "./order-items";
import { shipments } from "./shipments";
import { auditLogs } from "./audit-logs";
import { outboxEvents } from "./outbox-events";
import { orderStatusHistory } from "./order-status-history";
import { products, productBulkEdits, productVariants } from "./products";
import { bulkEditSelections } from "./bulk-edit-selections";
import { productBundleComponents } from "./bundles";
import {
  variantInventoryRevisions,
  inventoryBulkAdjustments,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  inventoryReservations,
} from "./inventory";
import { productListings } from "./product-listings";
import { deliveries, deliveryItems } from "./deliveries";
import { importRuns, importRunOffers } from "./import-runs";
import {
  marketplaceOffers,
  marketplaceOfferSyncRuns,
} from "./marketplace-offers";
import { orderSyncRuns } from "./order-sync-runs";
import { shipmentCommands } from "./shipment-commands";
import { webhookEvents } from "./webhook-events";

export const accountsRelations = relations(accounts, ({ many }) => ({
  users: many(users),
  userSessions: many(userSessions),
  passwordResetTokens: many(passwordResetTokens),
  apiKeys: many(apiKeys),
  integrations: many(integrations),
  orders: many(orders),
  auditLogs: many(auditLogs),
  outboxEvents: many(outboxEvents),
  orderStatusHistory: many(orderStatusHistory),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  account: one(accounts, {
    fields: [users.accountId],
    references: [accounts.id],
  }),
  sessions: many(userSessions),
  passwordResetTokens: many(passwordResetTokens, {
    relationName: "passwordResetTokenUser",
  }),
  issuedPasswordResetTokens: many(passwordResetTokens, {
    relationName: "passwordResetTokenCreator",
  }),
}));

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, {
    fields: [userSessions.userId],
    references: [users.id],
  }),
  account: one(accounts, {
    fields: [userSessions.accountId],
    references: [accounts.id],
  }),
}));

export const passwordResetTokensRelations = relations(
  passwordResetTokens,
  ({ one }) => ({
    user: one(users, {
      fields: [passwordResetTokens.userId],
      references: [users.id],
      relationName: "passwordResetTokenUser",
    }),
    account: one(accounts, {
      fields: [passwordResetTokens.accountId],
      references: [accounts.id],
    }),
    createdByUser: one(users, {
      fields: [passwordResetTokens.createdByUserId],
      references: [users.id],
      relationName: "passwordResetTokenCreator",
    }),
  }),
);

export const instanceSetupRelations = relations(instanceSetup, ({ one }) => ({
  completedByUser: one(users, {
    fields: [instanceSetup.completedByUserId],
    references: [users.id],
  }),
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
    parentIntegration: one(integrations, {
      fields: [integrations.parentIntegrationId],
      references: [integrations.id],
      relationName: "integrationParentChild",
    }),
    childIntegrations: many(integrations, {
      relationName: "integrationParentChild",
    }),
    orders: many(orders),
    orderSyncRuns: many(orderSyncRuns),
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

export const productsRelations = relations(products, ({ one, many }) => ({
  account: one(accounts, {
    fields: [products.accountId],
    references: [accounts.id],
  }),
  variants: many(productVariants),
}));

export const productVariantsRelations = relations(
  productVariants,
  ({ one, many }) => ({
    account: one(accounts, {
      fields: [productVariants.accountId],
      references: [accounts.id],
    }),
    product: one(products, {
      fields: [productVariants.productId],
      references: [products.id],
    }),
    revision: one(variantInventoryRevisions, {
      fields: [productVariants.accountId, productVariants.id],
      references: [
        variantInventoryRevisions.accountId,
        variantInventoryRevisions.variantId,
      ],
    }),
    inventoryLevels: many(inventoryLevels),
    inventoryLots: many(inventoryLots),
    inventoryMovements: many(inventoryMovements),
    inventoryReservations: many(inventoryReservations),
    listings: many(productListings),
  }),
);

export const variantInventoryRevisionsRelations = relations(
  variantInventoryRevisions,
  ({ one }) => ({
    account: one(accounts, {
      fields: [variantInventoryRevisions.accountId],
      references: [accounts.id],
    }),
    variant: one(productVariants, {
      fields: [variantInventoryRevisions.variantId],
      references: [productVariants.id],
    }),
  }),
);

export const inventoryLevelsRelations = relations(
  inventoryLevels,
  ({ one }) => ({
    account: one(accounts, {
      fields: [inventoryLevels.accountId],
      references: [accounts.id],
    }),
    variant: one(productVariants, {
      fields: [inventoryLevels.variantId],
      references: [productVariants.id],
    }),
  }),
);

export const inventoryMovementsRelations = relations(
  inventoryMovements,
  ({ one }) => ({
    account: one(accounts, {
      fields: [inventoryMovements.accountId],
      references: [accounts.id],
    }),
    variant: one(productVariants, {
      fields: [inventoryMovements.variantId],
      references: [productVariants.id],
    }),
  }),
);

export const inventoryLotsRelations = relations(inventoryLots, ({ one }) => ({
  account: one(accounts, {
    fields: [inventoryLots.accountId],
    references: [accounts.id],
  }),
  variant: one(productVariants, {
    fields: [inventoryLots.variantId],
    references: [productVariants.id],
  }),
  sourceMovement: one(inventoryMovements, {
    fields: [inventoryLots.sourceMovementId],
    references: [inventoryMovements.id],
  }),
}));

export const inventoryReservationsRelations = relations(
  inventoryReservations,
  ({ one }) => ({
    account: one(accounts, {
      fields: [inventoryReservations.accountId],
      references: [accounts.id],
    }),
    order: one(orders, {
      fields: [inventoryReservations.orderId],
      references: [orders.id],
    }),
    orderItem: one(orderItems, {
      fields: [inventoryReservations.orderItemId],
      references: [orderItems.id],
    }),
    variant: one(productVariants, {
      fields: [inventoryReservations.variantId],
      references: [productVariants.id],
    }),
  }),
);

export const productListingsRelations = relations(
  productListings,
  ({ one }) => ({
    account: one(accounts, {
      fields: [productListings.accountId],
      references: [accounts.id],
    }),
    variant: one(productVariants, {
      fields: [productListings.variantId],
      references: [productVariants.id],
    }),
    integration: one(integrations, {
      fields: [productListings.integrationId],
      references: [integrations.id],
    }),
  }),
);

export const deliveriesRelations = relations(deliveries, ({ one, many }) => ({
  account: one(accounts, {
    fields: [deliveries.accountId],
    references: [accounts.id],
  }),
  items: many(deliveryItems),
}));

export const deliveryItemsRelations = relations(deliveryItems, ({ one }) => ({
  account: one(accounts, {
    fields: [deliveryItems.accountId],
    references: [accounts.id],
  }),
  delivery: one(deliveries, {
    fields: [deliveryItems.deliveryId],
    references: [deliveries.id],
  }),
  variant: one(productVariants, {
    fields: [deliveryItems.variantId],
    references: [productVariants.id],
  }),
  lot: one(inventoryLots, {
    fields: [deliveryItems.lotId],
    references: [inventoryLots.id],
  }),
}));

export const orderSyncRunsRelations = relations(orderSyncRuns, ({ one }) => ({
  account: one(accounts, {
    fields: [orderSyncRuns.accountId],
    references: [accounts.id],
  }),
  integration: one(integrations, {
    fields: [orderSyncRuns.integrationId],
    references: [integrations.id],
  }),
  outboxEvent: one(outboxEvents, {
    fields: [orderSyncRuns.outboxEventId],
    references: [outboxEvents.id],
  }),
}));

export const bulkEditSelectionsRelations = relations(
  bulkEditSelections,
  ({ one }) => ({
    account: one(accounts, {
      fields: [bulkEditSelections.accountId],
      references: [accounts.id],
    }),
    createdByUser: one(users, {
      fields: [bulkEditSelections.createdByUserId],
      references: [users.id],
    }),
  }),
);

export const productBundleComponentsRelations = relations(
  productBundleComponents,
  ({ one }) => ({
    account: one(accounts, {
      fields: [productBundleComponents.accountId],
      references: [accounts.id],
    }),
    bundleVariant: one(productVariants, {
      fields: [productBundleComponents.bundleVariantId],
      references: [productVariants.id],
      relationName: "bundleParent",
    }),
    componentVariant: one(productVariants, {
      fields: [productBundleComponents.componentVariantId],
      references: [productVariants.id],
      relationName: "bundleComponent",
    }),
  }),
);

export const importRunsRelations = relations(importRuns, ({ one, many }) => ({
  account: one(accounts, {
    fields: [importRuns.accountId],
    references: [accounts.id],
  }),
  integration: one(integrations, {
    fields: [importRuns.integrationId],
    references: [integrations.id],
  }),
  offers: many(importRunOffers),
}));

export const importRunOffersRelations = relations(
  importRunOffers,
  ({ one }) => ({
    account: one(accounts, {
      fields: [importRunOffers.accountId],
      references: [accounts.id],
    }),
    importRun: one(importRuns, {
      fields: [importRunOffers.importRunId],
      references: [importRuns.id],
    }),
    integration: one(integrations, {
      fields: [importRunOffers.integrationId],
      references: [integrations.id],
    }),
    variant: one(productVariants, {
      fields: [importRunOffers.variantId],
      references: [productVariants.id],
    }),
    listing: one(productListings, {
      fields: [importRunOffers.listingId],
      references: [productListings.id],
    }),
  }),
);

export const inventoryBulkAdjustmentsRelations = relations(
  inventoryBulkAdjustments,
  ({ one }) => ({
    account: one(accounts, {
      fields: [inventoryBulkAdjustments.accountId],
      references: [accounts.id],
    }),
  }),
);

export const productBulkEditsRelations = relations(
  productBulkEdits,
  ({ one }) => ({
    account: one(accounts, {
      fields: [productBulkEdits.accountId],
      references: [accounts.id],
    }),
  }),
);

export const marketplaceOffersRelations = relations(
  marketplaceOffers,
  ({ one }) => ({
    account: one(accounts, {
      fields: [marketplaceOffers.accountId],
      references: [accounts.id],
    }),
    integration: one(integrations, {
      fields: [marketplaceOffers.integrationId],
      references: [integrations.id],
    }),
  }),
);

export const marketplaceOfferSyncRunsRelations = relations(
  marketplaceOfferSyncRuns,
  ({ one }) => ({
    account: one(accounts, {
      fields: [marketplaceOfferSyncRuns.accountId],
      references: [accounts.id],
    }),
    integration: one(integrations, {
      fields: [marketplaceOfferSyncRuns.integrationId],
      references: [integrations.id],
    }),
  }),
);

export const shipmentCommandsRelations = relations(
  shipmentCommands,
  ({ one }) => ({
    account: one(accounts, {
      fields: [shipmentCommands.accountId],
      references: [accounts.id],
    }),
    order: one(orders, {
      fields: [shipmentCommands.orderId],
      references: [orders.id],
    }),
    integration: one(integrations, {
      fields: [shipmentCommands.integrationId],
      references: [integrations.id],
    }),
  }),
);

export const webhookEventsRelations = relations(webhookEvents, ({ one }) => ({
  integration: one(integrations, {
    fields: [webhookEvents.integrationId],
    references: [integrations.id],
  }),
}));
