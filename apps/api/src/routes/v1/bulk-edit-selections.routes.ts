import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  BulkEditSelectionResponseSchema,
  CreateBulkEditSelectionRequestSchema,
  ProblemDetailsSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { BulkEditSelectionsService } from "../../services/bulk-edit/selections.service";

export interface BulkEditSelectionsRouteOptions {
  service?: BulkEditSelectionsService;
}

const SelectionParamSchema = Type.Object(
  {
    selectionId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

export const bulkEditSelectionsRoutes: FastifyPluginAsyncTypebox<
  BulkEditSelectionsRouteOptions
> = async (fastify, options) => {
  const getService = (): BulkEditSelectionsService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Bulk edit selections service is not configured.",
      );
    }
    return options.service;
  };

  fastify.post(
    "/bulk-edit/selections",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Bulk Edit"],
        summary: "Create a short-lived selection session for bulk editing",
        body: CreateBulkEditSelectionRequestSchema,
        response: {
          201: BulkEditSelectionResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createSelection(
        request.auth,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.get(
    "/bulk-edit/selections/:selectionId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Bulk Edit"],
        summary: "Load an active bulk-edit selection session",
        params: SelectionParamSchema,
        response: {
          200: BulkEditSelectionResponseSchema,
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
      return getService().getSelection(
        request.auth,
        request.params.selectionId,
      );
    },
  );
};
