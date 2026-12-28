import { Type } from "@sinclair/typebox";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  CreateIntegrationRequestSchema,
  IntegrationSchema,
  ListIntegrationSummariesResponseSchema,
  ListIntegrationsResponseSchema,
  ListOrderSyncRunsResponseSchema,
  ListProvidersResponseSchema,
  OAuthConfigResponseSchema,
  OAuthExchangeRequestSchema,
  OAuthExchangeResponseSchema,
  OAuthStartRequestSchema,
  OAuthStartResponseSchema,
  ProblemDetailsSchema,
  SyncIntegrationResponseSchema,
  SyncIntegrationStatusResponseSchema,
  UpdateIntegrationRequestSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import type { IntegrationsService } from "../../services/integrations.service";
import { UnauthorizedError } from "../../lib/errors/domain-errors";

export interface IntegrationsRouteOptions {
  service?: IntegrationsService;
}

export const integrationsRoutes: FastifyPluginAsyncTypebox<
  IntegrationsRouteOptions
> = async (fastify, options) => {
  const getService = (): IntegrationsService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Integrations service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/integrations",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "List integrations for the authenticated account",
        response: {
          200: ListIntegrationsResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const data = await getService().listIntegrations(request.auth);
      return { data };
    },
  );

  fastify.get(
    "/integrations/providers",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary:
          "List registered integration providers and declarative form manifests",
        response: {
          200: ListProvidersResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async () => {
      const data = getService().listProviders();
      return { data };
    },
  );

  fastify.get(
    "/integrations/summaries",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireAnyScope([
          "integrations:read",
          "orders:read",
          "shipments:create",
          "products:read",
        ]),
      ],
      schema: {
        tags: ["Integrations"],
        summary:
          "List lightweight integration names, types, providers, and statuses for operational views",
        response: {
          200: ListIntegrationSummariesResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const data = await getService().listIntegrationSummaries(request.auth);
      return { data };
    },
  );

  fastify.get(
    "/integrations/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "Get integration details by ID",
        params: UuidParamSchema,
        response: {
          200: IntegrationSchema,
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
      return getService().getIntegration(request.auth, request.params.id);
    },
  );

  fastify.post(
    "/integrations",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:write"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "Create a new integration with encrypted credentials",
        body: CreateIntegrationRequestSchema,
        response: {
          201: IntegrationSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createIntegration(
        request.auth,
        request.body,
      );
      return reply.code(201).send(created);
    },
  );

  fastify.patch(
    "/integrations/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:write"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "Update an integration",
        params: UuidParamSchema,
        body: UpdateIntegrationRequestSchema,
        response: {
          200: IntegrationSchema,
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
      return getService().updateIntegration(
        request.auth,
        request.params.id,
        request.body,
      );
    },
  );

  fastify.delete(
    "/integrations/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:write"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "Soft-deactivate an integration and schedule workflow cleanup",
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
      await getService().deactivateIntegration(request.auth, request.params.id);
      return reply.code(204).send(null);
    },
  );

  fastify.post(
    "/integrations/:id/sync",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:write"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary:
          "Enqueue an asynchronous marketplace order synchronization workflow",
        params: UuidParamSchema,
        response: {
          202: SyncIntegrationResponseSchema,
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
      const queued = await getService().triggerOrderSync(
        request.auth,
        request.params.id,
      );
      return reply.code(202).send(queued);
    },
  );

  fastify.get(
    "/integrations/:id/sync",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "List recent durable order sync runs for an integration",
        params: UuidParamSchema,
        response: {
          200: ListOrderSyncRunsResponseSchema,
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
      const runs = await getService().listOrderSyncRuns(
        request.auth,
        request.params.id,
      );
      return reply.code(200).send(runs);
    },
  );

  fastify.get(
    "/integrations/:id/sync/:syncRunId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "Get durable status of an integration order sync run",
        params: Type.Object(
          {
            id: Type.String({ format: "uuid" }),
            syncRunId: Type.String({ format: "uuid" }),
          },
          { additionalProperties: false },
        ),
        response: {
          200: SyncIntegrationStatusResponseSchema,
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
      const status = await getService().getOrderSyncStatus(
        request.auth,
        request.params.id,
        request.params.syncRunId,
      );
      return reply.code(200).send(status);
    },
  );

  const ProviderParamSchema = Type.Object(
    {
      provider: Type.String({ minLength: 1, maxLength: 64 }),
    },
    { additionalProperties: false },
  );

  fastify.get(
    "/integrations/providers/:provider/oauth/config",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary:
          "Check whether server-side OAuth2 is configured for a provider",
        params: ProviderParamSchema,
        response: {
          200: OAuthConfigResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      return getService().getProviderOAuthConfig(request.params.provider);
    },
  );

  fastify.post(
    "/integrations/providers/:provider/oauth/start",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:write"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary: "Generate a signed OAuth2 authorization URL for a provider",
        params: ProviderParamSchema,
        body: OAuthStartRequestSchema,
        response: {
          200: OAuthStartResponseSchema,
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
      return getService().startProviderOAuth(
        request.auth,
        request.params.provider,
        request.body,
      );
    },
  );

  fastify.post(
    "/integrations/providers/:provider/oauth/exchange",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:write"]),
      ],
      schema: {
        tags: ["Integrations"],
        summary:
          "Exchange a provider OAuth2 authorization code and store tokens",
        params: ProviderParamSchema,
        body: OAuthExchangeRequestSchema,
        response: {
          200: OAuthExchangeResponseSchema,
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
      return getService().exchangeProviderOAuth(
        request.auth,
        request.params.provider,
        request.body,
      );
    },
  );
};
