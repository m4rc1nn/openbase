import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  BulkStockAdjustmentRequestSchema,
  BulkStockAdjustmentResponseSchema,
  InventoryLevelsQuerySchema,
  InventoryLotSchema,
  InventoryLotsQuerySchema,
  InventoryMovementsQuerySchema,
  InventoryReservationsQuerySchema,
  ListInventoryLevelsResponseSchema,
  ListInventoryLotsResponseSchema,
  ListInventoryMovementsResponseSchema,
  ListInventoryReservationsResponseSchema,
  ProblemDetailsSchema,
  StockAdjustmentRequestSchema,
  StockAdjustmentResponseSchema,
  TriggerInventorySyncRequestSchema,
  TriggerInventorySyncResponseSchema,
  UpdateInventoryLotRequestSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { InventoryService } from "../../services/inventory.service";

export interface InventoryRouteOptions {
  service?: InventoryService;
}

const IdempotencyHeaderSchema = Type.Object({
  "idempotency-key": Type.Optional(
    Type.String({ minLength: 1, maxLength: 128 }),
  ),
});

const InventoryLotIdParamsSchema = Type.Object({
  id: Type.String({ format: "uuid" }),
});

export const inventoryRoutes: FastifyPluginAsyncTypebox<
  InventoryRouteOptions
> = async (fastify, options) => {
  const getService = (): InventoryService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Inventory service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/inventory/levels",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary: "List variant inventory levels with stock calculations",
        querystring: InventoryLevelsQuerySchema,
        response: {
          200: ListInventoryLevelsResponseSchema,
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
      return getService().listInventoryLevels(request.auth, request.query);
    },
  );

  fastify.post(
    "/inventory/adjustments",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary: "Apply an atomic SET or DELTA inventory stock adjustment",
        headers: IdempotencyHeaderSchema,
        body: StockAdjustmentRequestSchema,
        response: {
          200: StockAdjustmentResponseSchema,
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
      const idempotencyKey = request.headers["idempotency-key"];
      return getService().adjustStock(
        request.auth,
        request.body,
        idempotencyKey,
      );
    },
  );

  fastify.post(
    "/inventory/adjustments/bulk",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary:
          "Apply per-item transactional stock adjustments with request-level idempotency",
        headers: IdempotencyHeaderSchema,
        body: BulkStockAdjustmentRequestSchema,
        response: {
          200: BulkStockAdjustmentResponseSchema,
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
      const idempotencyKey = request.headers["idempotency-key"];
      return getService().bulkAdjustStock(
        request.auth,
        request.body,
        idempotencyKey,
      );
    },
  );

  fastify.get(
    "/inventory/movements",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary: "List immutable inventory movement ledger entries",
        querystring: InventoryMovementsQuerySchema,
        response: {
          200: ListInventoryMovementsResponseSchema,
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
      return getService().listInventoryMovements(request.auth, request.query);
    },
  );

  fastify.get(
    "/inventory/reservations",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary: "List inventory reservations for orders and variants",
        querystring: InventoryReservationsQuerySchema,
        response: {
          200: ListInventoryReservationsResponseSchema,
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
      return getService().listInventoryReservations(
        request.auth,
        request.query,
      );
    },
  );

  fastify.get(
    "/inventory/lots",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary: "List virtual FIFO inventory lots for variants",
        querystring: InventoryLotsQuerySchema,
        response: {
          200: ListInventoryLotsResponseSchema,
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
      return getService().listInventoryLots(request.auth, request.query);
    },
  );

  fastify.patch(
    "/inventory/lots/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary:
          "Update lot expiry dates or split a lot and its linked receipt line",
        params: InventoryLotIdParamsSchema,
        body: UpdateInventoryLotRequestSchema,
        response: {
          200: InventoryLotSchema,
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
      return getService().updateInventoryLot(
        request.auth,
        request.params.id,
        request.body,
      );
    },
  );

  fastify.post(
    "/inventory/sync",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Inventory"],
        summary: "Enqueue outbound stock sync for an integration",
        body: TriggerInventorySyncRequestSchema,
        response: {
          202: TriggerInventorySyncResponseSchema,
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
      const result = await getService().triggerInventorySync(
        request.auth,
        request.body,
      );
      return reply.status(202).send(result);
    },
  );
};
