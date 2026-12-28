import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import {
  BulkEditProductsPreviewRequestSchema,
  BulkEditProductsPreviewResponseSchema,
  BulkEditProductsRequestSchema,
  BulkEditProductsResponseSchema,
  BulkUpdateProductStatusRequestSchema,
  BulkUpdateProductStatusResponseSchema,
  CreateProductListingRequestSchema,
  CreateProductRequestSchema,
  CreateProductVariantInputSchema,
  DeleteWithUnlinkQuerySchema,
  ListProductsResponseSchema,
  ListStorageVariantsResponseSchema,
  ProblemDetailsSchema,
  ProductDetailResponseSchema,
  ProductListingSchema,
  ProductListQuerySchema,
  ProductSummarySchema,
  ProductVariantSchema,
  StorageVariantsQuerySchema,
  UpdateProductListingRequestSchema,
  UpdateProductRequestSchema,
  UpdateProductVariantRequestSchema,
  UuidParamSchema,
} from "@openbase/contracts";
import { UnauthorizedError } from "../../lib/errors/domain-errors";
import type { ProductsService } from "../../services/products.service";

export interface ProductsRouteOptions {
  service?: ProductsService;
}

const ProductVariantParamSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

const VariantParamSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

const VariantListingParamSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    listingId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);

export const productsRoutes: FastifyPluginAsyncTypebox<
  ProductsRouteOptions
> = async (fastify, options) => {
  const getService = (): ProductsService => {
    if (!options.service) {
      throw fastify.httpErrors.serviceUnavailable(
        "Products service is not configured.",
      );
    }
    return options.service;
  };

  fastify.get(
    "/products",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "List products using cursor pagination",
        querystring: ProductListQuerySchema,
        response: {
          200: ListProductsResponseSchema,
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
      return getService().listProducts(request.auth, request.query);
    },
  );

  fastify.get(
    "/products/variants",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Products"],
        summary:
          "List flat physical storage variants with sales velocity, planned incoming quantities, and min stock alerts",
        querystring: StorageVariantsQuerySchema,
        response: {
          200: ListStorageVariantsResponseSchema,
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
      return getService().listStorageVariants(request.auth, request.query);
    },
  );

  fastify.post(
    "/products",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Create a product with initial variants",
        body: CreateProductRequestSchema,
        response: {
          201: ProductSummarySchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createProduct(
        request.auth,
        request.body,
        request.id,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.post(
    "/products/bulk-status",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Bulk archive or restore products",
        body: BulkUpdateProductStatusRequestSchema,
        response: {
          200: BulkUpdateProductStatusResponseSchema,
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
      return getService().bulkUpdateProductStatus(request.auth, request.body);
    },
  );

  fastify.post(
    "/products/bulk-edit/preview",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Load product variants and stock versions for bulk editing",
        body: BulkEditProductsPreviewRequestSchema,
        response: {
          200: BulkEditProductsPreviewResponseSchema,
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
      return getService().previewBulkEditProducts(request.auth, request.body);
    },
  );

  fastify.post(
    "/products/bulk-edit",
    {
      onRequest: [fastify.authenticate],
      schema: {
        tags: ["Products"],
        summary:
          "Bulk edit product variants and stock with optimistic concurrency",
        headers: Type.Object({
          "idempotency-key": Type.Optional(
            Type.String({ minLength: 1, maxLength: 128 }),
          ),
        }),
        body: BulkEditProductsRequestSchema,
        response: {
          200: BulkEditProductsResponseSchema,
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
      return getService().bulkEditProducts(
        request.auth,
        request.body,
        request.headers["idempotency-key"],
      );
    },
  );

  fastify.post(
    "/products/:id/duplicate",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary:
          "Duplicate a product and its variants with race-safe unique SKUs",
        params: UuidParamSchema,
        response: {
          201: ProductSummarySchema,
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
      const created = await getService().duplicateProduct(
        request.auth,
        request.params.id,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.get(
    "/products/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:read"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Get product detail including variants and listings",
        params: UuidParamSchema,
        response: {
          200: ProductDetailResponseSchema,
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
      return getService().getProductDetail(request.auth, request.params.id);
    },
  );

  fastify.patch(
    "/products/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Update product metadata or status",
        params: UuidParamSchema,
        body: UpdateProductRequestSchema,
        response: {
          200: ProductSummarySchema,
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
      return getService().updateProduct(
        request.auth,
        request.params.id,
        request.body,
      );
    },
  );

  fastify.delete(
    "/products/:id",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Soft-delete a product",
        params: UuidParamSchema,
        querystring: DeleteWithUnlinkQuerySchema,
        response: {
          204: Type.Null(),
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      await getService().deleteProduct(
        request.auth,
        request.params.id,
        request.query,
      );
      return reply.status(204).send(null);
    },
  );

  fastify.post(
    "/products/:id/variants",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Add a variant to an existing product",
        params: UuidParamSchema,
        body: CreateProductVariantInputSchema,
        response: {
          201: ProductVariantSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      const created = await getService().createVariant(
        request.auth,
        request.params.id,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.patch(
    "/products/:id/variants/:variantId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Update a product variant",
        params: ProductVariantParamSchema,
        body: UpdateProductVariantRequestSchema,
        response: {
          200: ProductVariantSchema,
          400: ProblemDetailsSchema,
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      return getService().updateVariant(
        request.auth,
        request.params.id,
        request.params.variantId,
        request.body,
      );
    },
  );

  fastify.delete(
    "/products/:id/variants/:variantId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Soft-delete a product variant",
        params: ProductVariantParamSchema,
        querystring: DeleteWithUnlinkQuerySchema,
        response: {
          204: Type.Null(),
          401: ProblemDetailsSchema,
          403: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
          409: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.auth) {
        throw new UnauthorizedError("Authentication credentials are required.");
      }
      await getService().deleteVariant(
        request.auth,
        request.params.id,
        request.params.variantId,
        request.query,
      );
      return reply.status(204).send(null);
    },
  );

  fastify.post(
    "/variants/:variantId/listings",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Link a variant to a marketplace listing",
        params: VariantParamSchema,
        body: CreateProductListingRequestSchema,
        response: {
          201: ProductListingSchema,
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
      const created = await getService().createListing(
        request.auth,
        request.params.variantId,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  fastify.patch(
    "/variants/:variantId/listings/:listingId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Update marketplace listing sync settings",
        params: VariantListingParamSchema,
        body: UpdateProductListingRequestSchema,
        response: {
          200: ProductListingSchema,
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
      return getService().updateListing(
        request.auth,
        request.params.variantId,
        request.params.listingId,
        request.body,
      );
    },
  );

  fastify.delete(
    "/variants/:variantId/listings/:listingId",
    {
      onRequest: [
        fastify.authenticate,
        fastify.requireScopes(["products:write"]),
      ],
      schema: {
        tags: ["Products"],
        summary: "Unlink a marketplace listing",
        params: VariantListingParamSchema,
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
      await getService().deleteListing(
        request.auth,
        request.params.variantId,
        request.params.listingId,
      );
      return reply.status(204).send(null);
    },
  );
};
