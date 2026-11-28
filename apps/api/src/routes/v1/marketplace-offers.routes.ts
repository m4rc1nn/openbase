import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  AutoPairMarketplaceOffersRequestSchema,
  AutoPairMarketplaceOffersResponseSchema,
  ListMarketplaceOffersResponseSchema,
  MarketplaceOffersQuerySchema,
  PairMarketplaceOfferRequestSchema,
  ProblemDetailsSchema,
  SyncMarketplaceOffersResponseSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { MarketplaceOffersService } from "../../services/marketplace-offers.service";

export interface MarketplaceOffersRouteOptions {
  service?: MarketplaceOffersService;
}

const OfferParamSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

const PairResultSchema = Type.Object(
  {
    listingId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

export const marketplaceOffersRoutes: FastifyPluginAsyncTypebox<
  MarketplaceOffersRouteOptions
> = async (fastify, options) => {
  const getService = (): MarketplaceOffersService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Marketplace offers service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/marketplace-offers",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary: "List discovered marketplace offers with pairing status",
        querystring: MarketplaceOffersQuerySchema,
        response: {
          200: ListMarketplaceOffersResponseSchema,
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
      return getService().listOffers(request.auth, request.query);
    },
  );

  fastify.post(
    "/integrations/:id/marketplace-offers/sync",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Marketplace Offers", "Integrations"],
        summary: "Discover/refresh marketplace offers into staging buffer",
        params: UuidParamSchema,
        response: {
          202: SyncMarketplaceOffersResponseSchema,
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
      const res = await getService().syncOffers(
        request.auth,
        request.params.id,
      );
      return reply.status(202).send(res);
    },
  );

  fastify.post(
    "/marketplace-offers/auto-pair",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary:
          "Auto-pair unlinked marketplace offers to catalog variants by exact 1:1 SKU/EAN",
        body: AutoPairMarketplaceOffersRequestSchema,
        response: {
          200: AutoPairMarketplaceOffersResponseSchema,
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
      return getService().autoPairOffers(request.auth, request.body);
    },
  );

  fastify.post(
    "/marketplace-offers/:offerId/pair",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary: "Manually pair a marketplace offer to an OpenBase variant",
        params: OfferParamSchema,
        body: PairMarketplaceOfferRequestSchema,
        response: {
          200: PairResultSchema,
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
      return getService().pairOffer(
        request.auth,
        request.params.offerId,
        request.body,
      );
    },
  );

  fastify.delete(
    "/marketplace-offers/:offerId/pair",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary: "Unpair a marketplace offer from its OpenBase variant",
        params: OfferParamSchema,
        response: {
          204: Type.Null(),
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
      await getService().unpairOffer(request.auth, request.params.offerId);
      return reply.status(204).send(null);
    },
  );
};
