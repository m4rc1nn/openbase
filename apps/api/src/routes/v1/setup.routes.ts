import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  AuthSessionApiResponseSchema,
  CompleteSetupRequestSchema,
  ProblemDetailsSchema,
  SetupStatusResponseSchema,
} from "@openbase/contracts";
import type { SetupService } from "../../services/setup.service";

export interface SetupRouteOptions {
  service?: SetupService;
}

export const setupRoutes: FastifyPluginAsyncTypebox<SetupRouteOptions> = async (
  fastify,
  options,
) => {
  const getService = (): SetupService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Setup service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/setup/status",
    {
      schema: {
        tags: ["Setup"],
        summary: "Check whether initial administrator setup has been completed",
        response: {
          200: SetupStatusResponseSchema,
        },
      },
    },
    async () => {
      return getService().getStatus();
    },
  );

  fastify.post(
    "/setup/complete",
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: 15 * 60 * 1000,
        },
      },
      schema: {
        tags: ["Setup"],
        summary:
          "Create the initial administrator account on first installation",
        body: CompleteSetupRequestSchema,
        response: {
          201: AuthSessionApiResponseSchema,
          400: ProblemDetailsSchema,
          410: ProblemDetailsSchema,
          429: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      const userAgentHeader = request.headers["user-agent"];
      const result = await getService().completeSetup(request.body, {
        ipAddress: request.ip,
        userAgent:
          typeof userAgentHeader === "string" ? userAgentHeader : undefined,
      });

      return reply.code(201).send(result);
    },
  );
};
