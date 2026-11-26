import { Type } from "@sinclair/typebox";
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  ProblemDetailsSchema,
  WebhookAckResponseSchema,
  WebhookParamsSchema,
} from "@openbase/contracts";
import type { WebhooksService } from "../../services/webhooks.service";
import { BadRequestError } from "../../lib/errors/domain-errors";

export interface WebhooksRouteOptions {
  service?: WebhooksService;
}

export const webhooksRoutes: FastifyPluginAsyncTypebox<
  WebhooksRouteOptions
> = async (fastify, options) => {
  const getService = (): WebhooksService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Webhooks service is not configured.",
      );
    }
    return options.service;
  };

  fastify.post(
    "/webhooks/:provider/:integrationId",
    {
      bodyLimit: 1048576,
      config: {
        rawBody: true,
      },
      schema: {
        tags: ["Webhooks"],
        summary:
          "Ingest and verify provider webhook using integration-specific secret",
        params: WebhookParamsSchema,
        body: Type.Record(Type.String(), Type.Unknown()),
        response: {
          200: WebhookAckResponseSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          422: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.rawBody) {
        throw new BadRequestError("Raw request body is unavailable.");
      }

      return getService().ingestWebhook({
        provider: request.params.provider,
        integrationId: request.params.integrationId,
        rawBody: request.rawBody,
        headers: request.headers,
        payload: request.body,
      });
    },
  );
};
