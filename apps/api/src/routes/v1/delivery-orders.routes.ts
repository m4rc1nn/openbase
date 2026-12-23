import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  CreateDeliveryOrderSchema,
  DeliveryOrderSchema,
  ListDeliveryOrdersSchema,
  ProblemDetailsSchema,
  ReceiveDeliveryOrderSchema,
  DeliveryDetailSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { DeliveryOrdersService } from "../../services/delivery-orders.service";
import type { DeliveriesService } from "../../services/deliveries/deliveries.service";

export const deliveryOrdersRoutes: FastifyPluginAsyncTypebox<{
  service?: DeliveryOrdersService;
  deliveries?: DeliveriesService;
}> = async (fastify, options) => {
  const service = () => {
    if (!options.service)
      throw fastify.httpErrors.serviceUnavailable(
        "Delivery orders service is not configured.",
      );
    return options.service;
  };
  fastify.get(
    "/delivery-orders",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Delivery Orders"],
        response: {
          200: ListDeliveryOrdersSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth)
        throw new UnauthorizedError("Authentication credentials are required.");
      return service().list(request.auth);
    },
  );
  fastify.post(
    "/delivery-orders",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Delivery Orders"],
        body: CreateDeliveryOrderSchema,
        response: {
          201: DeliveryOrderSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth)
        throw new UnauthorizedError("Authentication credentials are required.");
      const result = await service().create(
        request.auth,
        request.body,
        request.auth.actorId,
      );
      return reply.code(201).send(result);
    },
  );
  fastify.post(
    "/delivery-orders/:id/receive",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Delivery Orders"],
        params: Type.Object({ id: Type.String({ format: "uuid" }) }),
        body: ReceiveDeliveryOrderSchema,
        response: {
          201: DeliveryDetailSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth)
        throw new UnauthorizedError("Authentication credentials are required.");
      if (!options.deliveries)
        throw fastify.httpErrors.serviceUnavailable(
          "Deliveries service is not configured.",
        );
      const source = await service().get(request.auth, request.params.id);
      const result = await options.deliveries.createDelivery(
        request.auth,
        {
          deliveryOrderId: source.id,
          supplierName: source.supplierName,
          externalDocumentNumber: request.body.externalDocumentNumber,
          receivedAt: request.body.receivedAt,
          notes: request.body.notes,
          items: request.body.items.map((item) => ({
            deliveryOrderItemId: item.deliveryOrderItemId,
            variantId: item.variantId,
            quantity: item.quantity,
            expiresAt: item.expiresAt,
          })),
        },
        Array.isArray(request.headers["idempotency-key"])
          ? request.headers["idempotency-key"][0]
          : request.headers["idempotency-key"],
      );
      return reply.code(201).send(result);
    },
  );
};
