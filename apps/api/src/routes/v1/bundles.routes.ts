import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  CreateSetFromOfferRequestSchema,
  ProblemDetailsSchema,
  ProductListingSchema,
  ProductSummarySchema,
  ProductVariantSchema,
  SetBundleComponentsRequestSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { BundlesService } from "../../services/bundles/bundles.service";

export interface BundlesRouteOptions {
  service?: BundlesService;
}

const VariantParamSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

const CreateSetFromOfferResponseSchema = Type.Object(
  {
    product: ProductSummarySchema,
    listing: ProductListingSchema,
  },
  { additionalProperties: false },
);

export const bundlesRoutes: FastifyPluginAsyncTypebox<
  BundlesRouteOptions
> = async (fastify, options) => {
  const getService = (): BundlesService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Bundles service is not configured.",
      );
    }
    return options.service;
  };

  fastify.patch(
    "/variants/:variantId/bundle-components",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products", "Bundles"],
        summary: "Replace component list for a set (bundle) variant",
        params: VariantParamSchema,
        body: SetBundleComponentsRequestSchema,
        response: {
          200: ProductVariantSchema,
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
      return getService().setBundleComponents(
        request.auth,
        request.params.variantId,
        request.body.components,
      );
    },
  );

  fastify.post(
    "/bundles/from-offer",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products", "Bundles"],
        summary: "Create a new set product and pair it to a marketplace offer",
        body: CreateSetFromOfferRequestSchema,
        response: {
          201: CreateSetFromOfferResponseSchema,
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
      const created = await getService().createSetFromOffer(
        request.auth,
        request.body,
      );
      return reply.code(201).send(created);
    },
  );
};
