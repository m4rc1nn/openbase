import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  AutoPairMarketplaceOffersRequestSchema,
  AutoPairMarketplaceOffersResponseSchema,
  BulkEditOffersPreviewRequestSchema,
  BulkEditOffersPreviewResponseSchema,
  BulkEditOffersRequestSchema,
  BulkEditOffersResponseSchema,
  BulkPairMarketplaceOffersRequestSchema,
  BulkPairMarketplaceOffersResponseSchema,
  BulkUnpairMarketplaceOffersRequestSchema,
  BulkUnpairMarketplaceOffersResponseSchema,
  ListMarketplaceOffersResponseSchema,
  ListMarketplaceOfferSyncRunsResponseSchema,
  MarketplaceOfferDetailSchema,
  MarketplaceOffersQuerySchema,
  MarketplaceOfferSyncRunSchema,
  PairMarketplaceOfferRequestSchema,
  ProblemDetailsSchema,
  SyncMarketplaceOffersResponseSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import {
  ForbiddenError,
  UnauthorizedError,
} from "../../lib/errors/domain-errors";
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

const SyncRunParamSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    syncId: Type.String({ format: "uuid" }),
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
        summary:
          "List discovered marketplace offers with pairing & sync status",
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

  fastify.get(
    "/marketplace-offers/:offerId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary:
          "Get full details and sync diagnostics for a marketplace offer",
        params: OfferParamSchema,
        response: {
          200: MarketplaceOfferDetailSchema,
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
      return getService().getOfferDetail(request.auth, request.params.offerId);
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
        summary:
          "Start (or return active) durable marketplace offer discovery sync run",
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

  fastify.get(
    "/integrations/:id/marketplace-offers/sync",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Marketplace Offers", "Integrations"],
        summary: "List recent durable offer sync runs for an integration",
        params: UuidParamSchema,
        response: {
          200: ListMarketplaceOfferSyncRunsResponseSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().listSyncRuns(request.auth, request.params.id);
    },
  );

  fastify.get(
    "/integrations/:id/marketplace-offers/sync/:syncId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["integrations:read"]),
      ],
      schema: {
        tags: ["Marketplace Offers", "Integrations"],
        summary: "Get durable marketplace offer sync run progress and status",
        params: SyncRunParamSchema,
        response: {
          200: MarketplaceOfferSyncRunSchema,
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
      return getService().getSyncRun(
        request.auth,
        request.params.id,
        request.params.syncId,
      );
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
    "/marketplace-offers/bulk-pair",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary:
          "Pair a selected batch of marketplace offers to a catalog variant with partial-success reporting",
        body: BulkPairMarketplaceOffersRequestSchema,
        response: {
          200: BulkPairMarketplaceOffersResponseSchema,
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
      if (
        request.body.initializeLocalStockFromOfferId &&
        !request.auth.scopes.includes("inventory:write")
      ) {
        throw new ForbiddenError(
          "Initializing local stock requires the 'inventory:write' scope.",
        );
      }
      return getService().bulkPairOffers(request.auth, request.body);
    },
  );

  fastify.post(
    "/marketplace-offers/bulk-unpair",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary: "Unpair a selected batch of marketplace offers",
        body: BulkUnpairMarketplaceOffersRequestSchema,
        response: {
          200: BulkUnpairMarketplaceOffersResponseSchema,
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
      return getService().bulkUnpairOffers(request.auth, request.body);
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
      if (
        request.body.initializeLocalStock &&
        !request.auth.scopes.includes("inventory:write")
      ) {
        throw new ForbiddenError("Missing required scope(s): inventory:write.");
      }
      const headerKey = request.headers["idempotency-key"];
      const idempotencyKey =
        request.body.idempotencyKey ??
        (typeof headerKey === "string" ? headerKey : undefined);
      return getService().pairOffer(request.auth, request.params.offerId, {
        ...request.body,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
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

  fastify.post(
    "/marketplace-offers/bulk-edit/preview",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary: "Load marketplace offers for bulk editing",
        body: BulkEditOffersPreviewRequestSchema,
        response: {
          200: BulkEditOffersPreviewResponseSchema,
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
      return getService().previewBulkEditOffers(request.auth, request.body);
    },
  );

  fastify.post(
    "/marketplace-offers/bulk-edit",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Marketplace Offers"],
        summary: "Bulk edit marketplace offer sync settings and stock caps",
        headers: Type.Object({
          "idempotency-key": Type.Optional(
            Type.String({ minLength: 1, maxLength: 128 }),
          ),
        }),
        body: BulkEditOffersRequestSchema,
        response: {
          200: BulkEditOffersResponseSchema,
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
      return getService().bulkEditOffers(
        request.auth,
        request.body,
        request.headers["idempotency-key"],
      );
    },
  );
};
