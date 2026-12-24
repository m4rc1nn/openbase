import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  AnalyticsOverviewQuerySchema,
  AnalyticsOverviewResponseSchema,
  ProblemDetailsSchema,
} from "@openbase/contracts";
import {
  DomainError,
  UnauthorizedError,
} from "../../lib/errors/domain-errors";
import { PROBLEM_TYPES } from "../../lib/errors/problem-details";
import type { AnalyticsService } from "../../services/analytics.service";

export interface AnalyticsRoutesOptions {
  service?: AnalyticsService;
}

export const analyticsRoutes: FastifyPluginAsyncTypebox<
  AnalyticsRoutesOptions
> = async (fastify, options) => {
  fastify.get(
    "/analytics/overview",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["analytics:read"]),
      ],
      schema: {
        tags: ["Analytics"],
        summary: "Get sales, margin, channel, and inventory analytics overview",
        querystring: AnalyticsOverviewQuerySchema,
        response: {
          200: AnalyticsOverviewResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          503: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      if (!options.service) {
        throw new DomainError({
          statusCode: 503,
          type: PROBLEM_TYPES.SERVICE_UNAVAILABLE,
          title: "Service Unavailable",
          detail: "Analytics service is currently unavailable.",
        });
      }
      return options.service.getOverview(request.auth, request.query);
    },
  );
};
