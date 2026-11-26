import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { AppServices } from "../../services/index";
import { apiKeysRoutes } from "./api-keys.routes";
import { integrationsRoutes } from "./integrations.routes";
import { ordersRoutes } from "./orders.routes";
import { shipmentsRoutes } from "./shipments.routes";
import { webhooksRoutes } from "./webhooks.routes";

export interface V1RoutesOptions {
  services: AppServices;
}

export const v1Routes: FastifyPluginAsyncTypebox<V1RoutesOptions> = async (
  fastify,
  options,
) => {
  await fastify.register(apiKeysRoutes, {
    service: options.services.apiKeys,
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
};
