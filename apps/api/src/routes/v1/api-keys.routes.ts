import { Type } from "@sinclair/typebox";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  CreateApiKeyRequestSchema,
  CreateApiKeyResponseSchema,
  ListApiKeysResponseSchema,
  ProblemDetailsSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import type { ApiKeysService } from "../../services/api-keys.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface ApiKeysRouteOptions {
  service?: ApiKeysService;
}

export const apiKeysRoutes: FastifyPluginAsyncTypebox<
  ApiKeysRouteOptions
> = async (fastify, options) => {
  const getService = (): ApiKeysService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "API keys service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/api-keys",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["api_keys:read"]),
      ],
      schema: {
        tags: ["API Keys"],
        summary: "List API keys for the authenticated account",
        response: {
          200: ListApiKeysResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const data = await getService().listApiKeys(request.auth);
      return { data };
    },
  );

  fastify.post(
    "/api-keys",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["api_keys:write"]),
      ],
      schema: {
        tags: ["API Keys"],
        summary: "Create a new API key (plaintext returned once)",
        body: CreateApiKeyRequestSchema,
        response: {
          201: CreateApiKeyResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createApiKey(
        request.auth,
        request.body,
      );
      return reply.code(201).send(created);
    },
  );

  fastify.delete(
    "/api-keys/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["api_keys:write"]),
      ],
      schema: {
        tags: ["API Keys"],
        summary: "Revoke an API key",
        params: UuidParamSchema,
        response: {
          204: Type.Null(),
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      await getService().revokeApiKey(request.auth, request.params.id);
      return reply.code(204).send(null);
    },
  );
};
