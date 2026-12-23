import { stockRoutes } from "./stock-operations";
import {
  SalesQuerySchema,
  SalesReportSchema,
  ProblemDetailsSchema,
} from "@openbase/contracts";
import type { FeatureFlags } from "@openbase/contracts";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { AppServices } from "../../services/index";
import { integrationsRoutes } from "./integrations.routes";
import { ordersRoutes } from "./orders.routes";
import { shipmentsRoutes } from "./shipments.routes";
import { webhooksRoutes } from "./webhooks.routes";
import { productsRoutes } from "./products.routes";
import { bundlesRoutes } from "./bundles.routes";
import { inventoryRoutes } from "./inventory.routes";
import { deliveriesRoutes } from "./deliveries.routes";
import { deliveryOrdersRoutes } from "./delivery-orders.routes";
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
  fastify.get(
    "/orders/dashboard",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["orders:read"])],
      schema: {
        tags: ["Orders"],
        querystring: SalesQuerySchema,
        response: { 200: SalesReportSchema, 400: ProblemDetailsSchema },
      },
    },
    async (request) => {
      if (!request.auth) throw fastify.httpErrors.unauthorized();
      const { from, to } = request.query;
      if (
        from > to ||
        Date.parse(to) - Date.parse(from) >= 366 * 86400000 ||
        from < "0002-01-01"
      )
        throw fastify.httpErrors.badRequest(
          "Choose a valid range of up to 366 days.",
        );
      if (!options.services.salesDashboard)
        throw fastify.httpErrors.serviceUnavailable();
      return options.services.salesDashboard(
        request.auth.accountId,
        request.query,
      );
    },
  );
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
  await fastify.register(stockRoutes, { services: options.services });
  await fastify.register(inventoryRoutes, {
    service: options.services.inventory,
  });
  await fastify.register(deliveriesRoutes, {
    service: options.services.deliveries,
  });
  await fastify.register(deliveryOrdersRoutes, {
    service: options.services.deliveryOrders,
    deliveries: options.services.deliveries,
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
