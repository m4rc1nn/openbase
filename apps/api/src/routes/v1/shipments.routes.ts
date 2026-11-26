import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  DispatchShipmentHeadersSchema,
  DispatchShipmentRequestSchema,
  DispatchShipmentResponseSchema,
  OrderIdParamSchema,
  ProblemDetailsSchema,
  ShipmentTrackingResponseSchema,
} from "@openbase/contracts";
import type { ShipmentsService } from "../../services/shipments.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface ShipmentsRouteOptions {
  service?: ShipmentsService;
}

export const shipmentsRoutes: FastifyPluginAsyncTypebox<
  ShipmentsRouteOptions
> = async (fastify, options) => {
  const getService = (): ShipmentsService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Shipments service is not configured.",
      );
    }
    return options.service;
  };

  fastify.post(
    "/shipments",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:create"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Idempotently enqueue courier shipment creation via outbox",
        headers: DispatchShipmentHeadersSchema,
        body: DispatchShipmentRequestSchema,
        response: {
          202: DispatchShipmentResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      const dispatched = await getService().dispatchShipment(
        request.auth,
        request.body,
        idempotencyKey,
      );
      return reply.code(202).send(dispatched);
    },
  );

  fastify.get(
    "/shipments/:orderId/tracking",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["shipments:read"]),
      ],
      schema: {
        tags: ["Shipments"],
        summary: "Get live courier tracking status for an order shipment",
        params: OrderIdParamSchema,
        response: {
          200: ShipmentTrackingResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().getTrackingStatus(
        request.auth,
        request.params.orderId,
      );
    },
  );
};
