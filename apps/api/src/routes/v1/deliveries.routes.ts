import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  CreateDeliveryRequestSchema,
  DeliveriesQuerySchema,
  DeliveryDetailSchema,
  DeliveryPrefillQuerySchema,
  DeliveryPrefillResponseSchema,
  DeliverySuppliersResponseSchema,
  ListDeliveriesResponseSchema,
  ProblemDetailsSchema,
  ReceiveDeliveryRequestSchema,
  UpdateDeliveryRequestSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { DeliveriesService } from "../../services/deliveries/deliveries.service";

export interface DeliveriesRouteOptions {
  service?: DeliveriesService;
}

const DeliveryIdParamsSchema = Type.Object({
  id: Type.String({ format: "uuid" }),
});

const IdempotencyHeaderSchema = Type.Object({
  "idempotency-key": Type.Optional(
    Type.String({ minLength: 1, maxLength: 128 }),
  ),
});

export const deliveriesRoutes: FastifyPluginAsyncTypebox<
  DeliveriesRouteOptions
> = async (fastify, options) => {
  const getService = (): DeliveriesService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Deliveries service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/deliveries",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary: "List goods receipt deliveries with item summaries",
        querystring: DeliveriesQuerySchema,
        response: {
          200: ListDeliveriesResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listDeliveries(request.auth, request.query);
    },
  );

  fastify.get(
    "/deliveries/suppliers",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary: "List distinct recent supplier names for autocomplete",
        response: {
          200: DeliverySuppliersResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listSuppliers(request.auth);
    },
  );

  fastify.get(
    "/deliveries/prefill",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary:
          "Resolve active physical product variants for bulk delivery creation",
        querystring: DeliveryPrefillQuerySchema,
        response: {
          200: DeliveryPrefillResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().prefillVariants(request.auth, request.query);
    },
  );

  fastify.get(
    "/deliveries/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary: "Get delivery detail with per-line lot consumption status",
        params: DeliveryIdParamsSchema,
        response: {
          200: DeliveryDetailSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().getDelivery(request.auth, request.params.id);
    },
  );

  fastify.post(
    "/deliveries",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary:
          "Create a delivery and immediately receive stock into FEFO lots",
        headers: IdempotencyHeaderSchema,
        body: CreateDeliveryRequestSchema,
        response: {
          201: DeliveryDetailSchema,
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
      const created = await getService().createDelivery(
        request.auth,
        request.body,
        idempotencyKey,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.post(
    "/deliveries/:id/receive",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireAnyScope(["deliveries:receive", "inventory:write"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary:
          "Confirm receipt of a planned delivery (ZD -> PZ) with editable quantities, expiry dates, and optional partial split",
        headers: IdempotencyHeaderSchema,
        params: DeliveryIdParamsSchema,
        body: ReceiveDeliveryRequestSchema,
        response: {
          200: DeliveryDetailSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().receiveDelivery(
        request.auth,
        request.params.id,
        request.body,
        request.headers["idempotency-key"],
      );
    },
  );

  fastify.patch(
    "/deliveries/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary: "Edit a past delivery and reconcile FEFO lots and stock",
        params: DeliveryIdParamsSchema,
        body: UpdateDeliveryRequestSchema,
        response: {
          200: DeliveryDetailSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().updateDelivery(
        request.auth,
        request.params.id,
        request.body,
      );
    },
  );

  fastify.delete(
    "/deliveries/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Deliveries"],
        summary:
          "Soft-delete an untouched delivery and reverse its stock receipts",
        params: DeliveryIdParamsSchema,
        response: {
          204: Type.Null(),
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      await getService().deleteDelivery(request.auth, request.params.id);
      return reply.status(204).send(null);
    },
  );
};
