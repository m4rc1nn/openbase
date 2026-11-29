import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  CreateWarehouseRequestSchema,
  ListWarehousesResponseSchema,
  ProblemDetailsSchema,
  UpdateWarehouseRequestSchema,
  UuidParamSchema,
  WarehouseSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { WarehousesService } from "../../services/warehouses.service";

export interface WarehousesRouteOptions {
  service?: WarehousesService;
}

export const warehousesRoutes: FastifyPluginAsyncTypebox<
  WarehousesRouteOptions
> = async (fastify, options) => {
  const getService = (): WarehousesService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Warehouses service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/warehouses",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:read"]),
      ],
      schema: {
        tags: ["Warehouses"],
        summary: "List account warehouses",
        response: {
          200: ListWarehousesResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listWarehouses(request.auth);
    },
  );

  fastify.post(
    "/warehouses",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Warehouses"],
        summary: "Create a warehouse",
        body: CreateWarehouseRequestSchema,
        response: {
          201: WarehouseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createWarehouse(
        request.auth,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.patch(
    "/warehouses/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["inventory:write"]),
      ],
      schema: {
        tags: ["Warehouses"],
        summary: "Update a warehouse",
        params: UuidParamSchema,
        body: UpdateWarehouseRequestSchema,
        response: {
          200: WarehouseSchema,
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
      return getService().updateWarehouse(
        request.auth,
        request.params.id,
        request.body,
      );
    },
  );
};
