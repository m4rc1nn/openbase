import type { FeatureFlags } from "@openbase/contracts";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { AppServices } from "../../services/index";
import { analyticsRoutes } from "./analytics.routes";
import { integrationsRoutes } from "./integrations.routes";
import { ordersRoutes } from "./orders.routes";
import { shipmentsRoutes } from "./shipments.routes";
import { webhooksRoutes } from "./webhooks.routes";
import { productsRoutes } from "./products.routes";
import { bundlesRoutes } from "./bundles.routes";
import { inventoryRoutes } from "./inventory.routes";
import { deliveriesRoutes } from "./deliveries.routes";
import { importRunsRoutes } from "./import-runs.routes";
import { marketplaceOffersRoutes } from "./marketplace-offers.routes";
import { bulkEditSelectionsRoutes } from "./bulk-edit-selections.routes";
import { setupRoutes } from "./setup.routes";
import { authRoutes } from "./auth.routes";
import { usersRoutes } from "./users.routes";

export interface V1RoutesOptions {
  services: AppServices;
  getFeatureFlags?: () => FeatureFlags;
}

export const v1Routes: FastifyPluginAsyncTypebox<V1RoutesOptions> = async (
  fastify,
  options,
) => {
  await fastify.register(analyticsRoutes, {
    service: options.services.analytics,
  });
  await fastify.register(setupRoutes, {
    service: options.services.setup,
  });
  await fastify.register(authRoutes, {
    service: options.services.auth,
    getFeatureFlags: options.getFeatureFlags,
  });
  await fastify.register(usersRoutes, {
    service: options.services.users,
  });
  await fastify.register(integrationsRoutes, {
    service: options.services.integrations,
  });
  await fastify.register(ordersRoutes, {
    service: options.services.orders,
  });
  await fastify.register(shipmentsRoutes, {
    service: options.services.shipments,
  });
  await fastify.register(webhooksRoutes, {
    service: options.services.webhooks,
  });
  await fastify.register(productsRoutes, {
    service: options.services.products,
  });
  await fastify.register(bundlesRoutes, {
    service: options.services.bundles,
  });
  await fastify.register(inventoryRoutes, {
    service: options.services.inventory,
  });
  await fastify.register(deliveriesRoutes, {
    service: options.services.deliveries,
  });
  await fastify.register(importRunsRoutes, {
    service: options.services.importRuns,
  });
  await fastify.register(marketplaceOffersRoutes, {
    service: options.services.marketplaceOffers,
  });
  await fastify.register(bulkEditSelectionsRoutes, {
    service: options.services.bulkEditSelections,
  });
};
