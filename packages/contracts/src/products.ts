import { Type, type Static } from "@sinclair/typebox";
import { CursorPageInfoSchema } from "./common";

export enum ProductStatus {
  ACTIVE = "ACTIVE",
  ARCHIVED = "ARCHIVED",
}
export const ProductStatusSchema = Type.Enum(ProductStatus);

export enum ProductStockStatus {
  IN_STOCK = "IN_STOCK",
  LOW_STOCK = "LOW_STOCK",
  OUT_OF_STOCK = "OUT_OF_STOCK",
}
export const ProductStockStatusSchema = Type.Enum(ProductStockStatus);

export const ProductLinkedIntegrationSummarySchema = Type.Object(
  {
    integrationId: Type.String({ format: "uuid" }),
    name: Type.String(),
    provider: Type.String(),
  },
  { additionalProperties: false },
);
export type ProductLinkedIntegrationSummary = Static<
  typeof ProductLinkedIntegrationSummarySchema
>;

export const ProductListingSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    integrationName: Type.Optional(Type.String()),
    integrationProvider: Type.Optional(Type.String()),
    externalOfferId: Type.String({ minLength: 1 }),
    externalSku: Type.Union([Type.String(), Type.Null()]),
    offerTitle: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    offerImageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    offerPriceGross: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    offerCurrency: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    offerPublicationStatus: Type.Optional(
      Type.Union([Type.String(), Type.Null()]),
    ),
    offerAvailableStock: Type.Optional(
      Type.Union([Type.Integer(), Type.Null()]),
    ),
    offerExternalUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    offerEan: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    syncStockEnabled: Type.Boolean(),
    requestedVersion: Type.Integer(),
    lastSyncedVersion: Type.Integer(),
    lastSyncedStock: Type.Union([Type.Integer(), Type.Null()]),
    lastSyncedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    lastSyncError: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type ProductListing = Static<typeof ProductListingSchema>;

export const CreateProductListingRequestSchema = Type.Object(
  {
    integrationId: Type.String({ format: "uuid" }),
    externalOfferId: Type.String({ minLength: 1, maxLength: 128 }),
    externalSku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    syncStockEnabled: Type.Optional(Type.Boolean({ default: true })),
  },
  { additionalProperties: false },
);
export type CreateProductListingRequest = Static<
  typeof CreateProductListingRequestSchema
>;

export const UpdateProductListingRequestSchema = Type.Object(
  {
    externalSku: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()]),
    ),
    syncStockEnabled: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export type UpdateProductListingRequest = Static<
  typeof UpdateProductListingRequestSchema
>;

export const ProductVariantSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    sku: Type.String({ minLength: 1, maxLength: 128 }),
    ean: Type.Union([Type.String(), Type.Null()]),
    name: Type.String({ minLength: 1, maxLength: 255 }),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    priceGross: Type.String(),
    currency: Type.String({ minLength: 3, maxLength: 3 }),
    vatRate: Type.Union([Type.String(), Type.Null()]),
    weightGrams: Type.Union([Type.Integer(), Type.Null()]),
    lengthMm: Type.Union([Type.Integer(), Type.Null()]),
    widthMm: Type.Union([Type.Integer(), Type.Null()]),
    heightMm: Type.Union([Type.Integer(), Type.Null()]),
    attributes: Type.Record(Type.String(), Type.Unknown()),
    aggregateRevision: Type.Integer(),
    totalOnHand: Type.Integer(),
    totalReserved: Type.Integer(),
    totalUnreserved: Type.Integer(),
    totalSellable: Type.Integer(),
    listingsCount: Type.Integer(),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type ProductVariant = Static<typeof ProductVariantSchema>;

export const CreateProductVariantInputSchema = Type.Object(
  {
    sku: Type.String({ minLength: 1, maxLength: 128 }),
    ean: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    name: Type.String({ minLength: 1, maxLength: 255 }),
    imageUrl: Type.Optional(
      Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    ),
    priceGross: Type.Number({ minimum: 0 }),
    currency: Type.Optional(
      Type.String({ minLength: 3, maxLength: 3, default: "PLN" }),
    ),
    vatRate: Type.Optional(
      Type.Union([Type.Number({ minimum: 0, maximum: 100 }), Type.Null()]),
    ),
    weightGrams: Type.Optional(Type.Integer({ minimum: 0 })),
    lengthMm: Type.Optional(Type.Integer({ minimum: 0 })),
    widthMm: Type.Optional(Type.Integer({ minimum: 0 })),
    heightMm: Type.Optional(Type.Integer({ minimum: 0 })),
    attributes: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    initialStock: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type CreateProductVariantInput = Static<
  typeof CreateProductVariantInputSchema
>;

export const UpdateProductVariantRequestSchema = Type.Object(
  {
    sku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    ean: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
    ),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    imageUrl: Type.Optional(
      Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    ),
    priceGross: Type.Optional(Type.Number({ minimum: 0 })),
    currency: Type.Optional(Type.String({ minLength: 3, maxLength: 3 })),
    vatRate: Type.Optional(
      Type.Union([Type.Number({ minimum: 0, maximum: 100 }), Type.Null()]),
    ),
    weightGrams: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    lengthMm: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    widthMm: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    heightMm: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    attributes: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type UpdateProductVariantRequest = Static<
  typeof UpdateProductVariantRequestSchema
>;

export const ProductSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    name: Type.String(),
    description: Type.Union([Type.String(), Type.Null()]),
    category: Type.Union([Type.String(), Type.Null()]),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    status: ProductStatusSchema,
    metadata: Type.Record(Type.String(), Type.Unknown()),
    variants: Type.Array(ProductVariantSchema),
    linkedIntegrations: Type.Optional(
      Type.Array(ProductLinkedIntegrationSummarySchema),
    ),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type ProductSummary = Static<typeof ProductSummarySchema>;

export const CreateProductRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 255 }),
    description: Type.Optional(Type.String({ maxLength: 4000 })),
    category: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    imageUrl: Type.Optional(
      Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    ),
    status: Type.Optional(ProductStatusSchema),
    metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    variants: Type.Array(CreateProductVariantInputSchema, {
      minItems: 1,
      maxItems: 50,
    }),
  },
  { additionalProperties: false },
);
export type CreateProductRequest = Static<typeof CreateProductRequestSchema>;

export const UpdateProductRequestSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    description: Type.Optional(
      Type.Union([Type.String({ maxLength: 4000 }), Type.Null()]),
    ),
    category: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 120 }), Type.Null()]),
    ),
    imageUrl: Type.Optional(
      Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    ),
    status: Type.Optional(ProductStatusSchema),
    metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type UpdateProductRequest = Static<typeof UpdateProductRequestSchema>;

export const ProductListQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
    status: Type.Optional(ProductStatusSchema),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    hasLowStock: Type.Optional(Type.Boolean()),
    stockStatus: Type.Optional(ProductStockStatusSchema),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
export type ProductListQuery = Static<typeof ProductListQuerySchema>;

export const BulkUpdateProductStatusRequestSchema = Type.Object(
  {
    productIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    status: ProductStatusSchema,
  },
  { additionalProperties: false },
);
export type BulkUpdateProductStatusRequest = Static<
  typeof BulkUpdateProductStatusRequestSchema
>;

export const BulkUpdateProductStatusResponseSchema = Type.Object(
  {
    updatedCount: Type.Integer(),
    products: Type.Array(ProductSummarySchema),
  },
  { additionalProperties: false },
);
export type BulkUpdateProductStatusResponse = Static<
  typeof BulkUpdateProductStatusResponseSchema
>;

export const ListProductsResponseSchema = Type.Object(
  {
    data: Type.Array(ProductSummarySchema),
    pageInfo: CursorPageInfoSchema,
  },
  { additionalProperties: false },
);
export type ListProductsResponse = Static<typeof ListProductsResponseSchema>;

export const ProductDetailResponseSchema = Type.Object(
  {
    product: ProductSummarySchema,
    listings: Type.Array(ProductListingSchema),
  },
  { additionalProperties: false },
);
export type ProductDetailResponse = Static<typeof ProductDetailResponseSchema>;

export const BulkEditProductsPreviewRequestSchema = Type.Object(
  {
    productIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type BulkEditProductsPreviewRequest = Static<
  typeof BulkEditProductsPreviewRequestSchema
>;

export const BulkEditProductPreviewRowSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    productStatus: ProductStatusSchema,
    variantId: Type.String({ format: "uuid" }),
    variantName: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    priceGross: Type.String(),
    currency: Type.String({ minLength: 3, maxLength: 3 }),
    updatedAt: Type.String({ format: "date-time" }),
    stockOnHand: Type.Union([Type.Integer(), Type.Null()]),
    stockReserved: Type.Union([Type.Integer(), Type.Null()]),
    stockVersion: Type.Union([Type.Integer(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type BulkEditProductPreviewRow = Static<
  typeof BulkEditProductPreviewRowSchema
>;

export const BulkEditProductsPreviewResponseSchema = Type.Object(
  {
    canEditCatalog: Type.Boolean(),
    canEditStock: Type.Boolean(),
    rows: Type.Array(BulkEditProductPreviewRowSchema),
  },
  { additionalProperties: false },
);
export type BulkEditProductsPreviewResponse = Static<
  typeof BulkEditProductsPreviewResponseSchema
>;

export const BulkEditProductRowInputSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    expectedUpdatedAt: Type.String({ format: "date-time" }),
    sku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    ean: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
    ),
    priceGross: Type.Optional(Type.Number({ minimum: 0 })),
    currency: Type.Optional(Type.String({ minLength: 3, maxLength: 3 })),
    stockQuantity: Type.Optional(Type.Integer({ minimum: 0 })),
    expectedStockVersion: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type BulkEditProductRowInput = Static<
  typeof BulkEditProductRowInputSchema
>;

export const BulkEditProductsRequestSchema = Type.Object(
  {
    reason: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
    rows: Type.Array(BulkEditProductRowInputSchema, {
      minItems: 1,
      maxItems: 100,
    }),
  },
  { additionalProperties: false },
);
export type BulkEditProductsRequest = Static<
  typeof BulkEditProductsRequestSchema
>;

export const BulkEditProductLatestValuesSchema = Type.Object(
  {
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    priceGross: Type.String(),
    currency: Type.String(),
    updatedAt: Type.String({ format: "date-time" }),
    stockOnHand: Type.Union([Type.Integer(), Type.Null()]),
    stockVersion: Type.Union([Type.Integer(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type BulkEditProductLatestValues = Static<
  typeof BulkEditProductLatestValuesSchema
>;

export const BulkEditProductRowResultSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    status: Type.Union([
      Type.Literal("UPDATED"),
      Type.Literal("CONFLICT"),
      Type.Literal("VALIDATION_ERROR"),
    ]),
    conflictFields: Type.Optional(
      Type.Array(Type.Union([Type.Literal("CATALOG"), Type.Literal("STOCK")])),
    ),
    error: Type.Optional(Type.String()),
    latestValues: Type.Optional(BulkEditProductLatestValuesSchema),
  },
  { additionalProperties: false },
);
export type BulkEditProductRowResult = Static<
  typeof BulkEditProductRowResultSchema
>;

export const BulkEditProductsResponseSchema = Type.Object(
  {
    replayed: Type.Boolean(),
    updatedCount: Type.Integer(),
    conflictCount: Type.Integer(),
    errorCount: Type.Integer(),
    results: Type.Array(BulkEditProductRowResultSchema),
  },
  { additionalProperties: false },
);
export type BulkEditProductsResponse = Static<
  typeof BulkEditProductsResponseSchema
>;
