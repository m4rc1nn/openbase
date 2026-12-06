import { Type } from "@sinclair/typebox";
import { SalesDashboardSchema } from "@openbase/contracts";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { AppServices } from "../../services/index";
import { integrationsRoutes } from "./integrations.routes";
import { ordersRoutes } from "./orders.routes";
import { shipmentsRoutes } from "./shipments.routes";
import { webhooksRoutes } from "./webhooks.routes";
import { productsRoutes } from "./products.routes";
import { inventoryRoutes } from "./inventory.routes";
import { importRunsRoutes } from "./import-runs.routes";
import { marketplaceOffersRoutes } from "./marketplace-offers.routes";

export interface V1RoutesOptions {
  services: AppServices;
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
        querystring: Type.Object({
          compare: Type.Union([
            Type.Literal("week"),
            Type.Literal("yesterday"),
          ]),
        }),
        response: { 200: SalesDashboardSchema },
      },
    },
    async (request) => {
      if (!request.auth) throw fastify.httpErrors.unauthorized();
      if (!options.services.salesDashboard)
        throw fastify.httpErrors.serviceUnavailable();
      return options.services.salesDashboard(
        request.auth.accountId,
        request.query.compare === "week" ? 7 : 1,
      );
    },
  );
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
  await fastify.register(inventoryRoutes, {
    service: options.services.inventory,
  });
  await fastify.register(importRunsRoutes, {
    service: options.services.importRuns,
  });
  await fastify.register(marketplaceOffersRoutes, {
    service: options.services.marketplaceOffers,
  });
};
