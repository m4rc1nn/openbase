import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  BatchUpdateOrderStatusResponseSchema,
  BatchUpdateOrderStatusSchema,
  ListOrdersResponseSchema,
  OrderDetailResponseSchema,
  OrderListQuerySchema,
  OrderSummarySchema,
  ProblemDetailsSchema,
  UpdateOrderStatusRequestSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import type { OrdersService } from "../../services/orders.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface OrdersRouteOptions {
  service?: OrdersService;
}

export const ordersRoutes: FastifyPluginAsyncTypebox<
  OrdersRouteOptions
> = async (fastify, options) => {
  const getService = (): OrdersService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Orders service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/orders",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["orders:read"])],
      schema: {
        tags: ["Orders"],
        summary: "List orders using cursor pagination",
        querystring: OrderListQuerySchema,
        response: {
          200: ListOrdersResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listOrders(request.auth, request.query);
    },
  );

  fastify.get(
    "/orders/:id",
    {
      onRequest: [fastify.authenticate, fastify.requireScopes(["orders:read"])],
      schema: {
        tags: ["Orders"],
        summary: "Get order details including line items and status history",
        params: UuidParamSchema,
        response: {
          200: OrderDetailResponseSchema,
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
      return getService().getOrderDetail(request.auth, request.params.id);
    },
  );

  fastify.patch(
    "/orders/:id/status",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["orders:write"]),
      ],
      schema: {
        tags: ["Orders"],
        summary: "Atomically transition order status",
        params: UuidParamSchema,
        body: UpdateOrderStatusRequestSchema,
        response: {
          200: OrderSummarySchema,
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
      return getService().updateOrderStatus(
        request.auth,
        request.params.id,
        request.body,
        request.id,
      );
    },
  );

  fastify.post(
    "/orders/batch-status",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["orders:write"]),
      ],
      schema: {
        tags: ["Orders"],
        summary:
          "Atomically transition status for a batch of orders (all-or-nothing)",
        body: BatchUpdateOrderStatusSchema,
        response: {
          200: BatchUpdateOrderStatusResponseSchema,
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
      return getService().batchUpdateOrderStatus(
        request.auth,
        request.body,
        request.id,
      );
    },
  );
};
