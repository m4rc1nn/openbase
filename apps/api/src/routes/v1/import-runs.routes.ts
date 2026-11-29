import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import { hasScope } from "@openbase/authorization";
import {
  ImportRunSchema,
  ListImportRunsResponseSchema,
  ProblemDetailsSchema,
  StartImportOffersRequestSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import {
  ForbiddenError,
  UnauthorizedError,
} from "../../lib/errors/domain-errors";
import type { ImportRunsService } from "../../services/import-runs.service";

export interface ImportRunsRouteOptions {
  service?: ImportRunsService;
}

const IdempotencyHeaderSchema = Type.Object({
  "idempotency-key": Type.Optional(
    Type.String({ minLength: 1, maxLength: 128 }),
  ),
});

const RunParamSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    runId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

export const importRunsRoutes: FastifyPluginAsyncTypebox<
  ImportRunsRouteOptions
> = async (fastify, options) => {
  const getService = (): ImportRunsService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Import runs service is not configured.",
      );
    }
    return options.service;
  };

  fastify.post(
    "/integrations/:id/import-offers",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read", "products:write"]),
      ],
      schema: {
        tags: ["Integrations", "Products"],
        summary: "Start an idempotent two-pass offer import from a marketplace",
        params: UuidParamSchema,
        headers: IdempotencyHeaderSchema,
        body: StartImportOffersRequestSchema,
        response: {
          202: ImportRunSchema,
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

      const importInitialStock = request.body.importInitialStock ?? true;
      if (importInitialStock && !hasScope(request.auth, "inventory:write")) {
        throw new ForbiddenError(
          "Scope 'inventory:write' is required when importInitialStock is true.",
        );
      }

      const run = await getService().startImportOffers(
        request.auth,
        request.params.id,
        request.body,
        request.headers["idempotency-key"],
      );
      return reply.status(202).send(run);
    },
  );

  fastify.get(
    "/integrations/:id/import-offers",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read", "products:read"]),
      ],
      schema: {
        tags: ["Integrations", "Products"],
        summary: "List recent offer import runs for an integration",
        params: UuidParamSchema,
        response: {
          200: ListImportRunsResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listImportRuns(request.auth, request.params.id);
    },
  );

  fastify.get(
    "/integrations/:id/import-offers/:runId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read", "products:read"]),
      ],
      schema: {
        tags: ["Integrations", "Products"],
        summary: "Get offer import run progress and conflicts",
        params: RunParamSchema,
        response: {
          200: ImportRunSchema,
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
      return getService().getImportRun(
        request.auth,
        request.params.id,
        request.params.runId,
      );
    },
  );
};
