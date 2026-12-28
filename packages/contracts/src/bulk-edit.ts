import { Type, type Static } from "@sinclair/typebox";
import { ProductStatusSchema } from "./products";

export const MAX_BULK_EDIT_SELECTION_IDS = 2500;
export const MAX_BULK_EDIT_PREVIEW_CHUNK = 500;
export const MAX_BULK_EDIT_SAVE_CHUNK = 100;
export const BULK_EDIT_DIRECT_URL_IDS_LIMIT = 50;

export const BULK_EDIT_ENTITY_TYPES = [
  "PRODUCTS",
  "SETS",
  "MARKETPLACE_OFFERS",
] as const;
export enum BulkEditEntityType {
  PRODUCTS = "PRODUCTS",
  SETS = "SETS",
  MARKETPLACE_OFFERS = "MARKETPLACE_OFFERS",
}
export const BulkEditEntityTypeSchema = Type.Enum(BulkEditEntityType);

export const CreateBulkEditSelectionRequestSchema = Type.Object(
  {
    entityType: BulkEditEntityTypeSchema,
    entityIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: MAX_BULK_EDIT_SELECTION_IDS,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type CreateBulkEditSelectionRequest = Static<
  typeof CreateBulkEditSelectionRequestSchema
>;

export const BulkEditSelectionResponseSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    entityType: BulkEditEntityTypeSchema,
    entityIds: Type.Array(Type.String({ format: "uuid" })),
    count: Type.Integer({ minimum: 1 }),
    expiresAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type BulkEditSelectionResponse = Static<
  typeof BulkEditSelectionResponseSchema
>;

// ---------------------------------------------------------------------------
// Sets (Bundles) Bulk Edit
// ---------------------------------------------------------------------------

export const BulkEditSetsPreviewRequestSchema = Type.Object(
  {
    productIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: MAX_BULK_EDIT_PREVIEW_CHUNK,
        uniqueItems: true,
      }),
    ),
    selectionId: Type.Optional(Type.String({ format: "uuid" })),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: MAX_BULK_EDIT_PREVIEW_CHUNK }),
    ),
  },
  { additionalProperties: false },
);
export type BulkEditSetsPreviewRequest = Static<
  typeof BulkEditSetsPreviewRequestSchema
>;

export const BulkEditSetPreviewRowSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    name: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    status: ProductStatusSchema,
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    componentImageUrls: Type.Array(Type.String()),
    componentsCount: Type.Integer({ minimum: 0 }),
    updatedAt: Type.String({ format: "date-time" }),
    variantUpdatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type BulkEditSetPreviewRow = Static<typeof BulkEditSetPreviewRowSchema>;

export const BulkEditSetsPreviewResponseSchema = Type.Object(
  {
    canEditCatalog: Type.Boolean(),
    totalCount: Type.Integer({ minimum: 0 }),
    rows: Type.Array(BulkEditSetPreviewRowSchema),
  },
  { additionalProperties: false },
);
export type BulkEditSetsPreviewResponse = Static<
  typeof BulkEditSetsPreviewResponseSchema
>;

export const BulkEditSetRowInputSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    expectedUpdatedAt: Type.String({ format: "date-time" }),
    expectedVariantUpdatedAt: Type.String({ format: "date-time" }),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    sku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    ean: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
    ),
    status: Type.Optional(ProductStatusSchema),
  },
  { additionalProperties: false },
);
export type BulkEditSetRowInput = Static<typeof BulkEditSetRowInputSchema>;

export const BulkEditSetsRequestSchema = Type.Object(
  {
    rows: Type.Array(BulkEditSetRowInputSchema, {
      minItems: 1,
      maxItems: MAX_BULK_EDIT_SAVE_CHUNK,
    }),
  },
  { additionalProperties: false },
);
export type BulkEditSetsRequest = Static<typeof BulkEditSetsRequestSchema>;

export const BulkEditSetLatestValuesSchema = Type.Object(
  {
    name: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    status: ProductStatusSchema,
    updatedAt: Type.String({ format: "date-time" }),
    variantUpdatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type BulkEditSetLatestValues = Static<
  typeof BulkEditSetLatestValuesSchema
>;

export const BulkEditSetRowResultSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    status: Type.Union([
      Type.Literal("UPDATED"),
      Type.Literal("CONFLICT"),
      Type.Literal("VALIDATION_ERROR"),
    ]),
    error: Type.Optional(Type.String()),
    latestValues: Type.Optional(BulkEditSetLatestValuesSchema),
  },
  { additionalProperties: false },
);
export type BulkEditSetRowResult = Static<typeof BulkEditSetRowResultSchema>;

export const BulkEditSetsResponseSchema = Type.Object(
  {
    replayed: Type.Boolean(),
    updatedCount: Type.Integer({ minimum: 0 }),
    conflictCount: Type.Integer({ minimum: 0 }),
    errorCount: Type.Integer({ minimum: 0 }),
    results: Type.Array(BulkEditSetRowResultSchema),
  },
  { additionalProperties: false },
);
export type BulkEditSetsResponse = Static<typeof BulkEditSetsResponseSchema>;

// ---------------------------------------------------------------------------
// Marketplace Offers Bulk Edit
// ---------------------------------------------------------------------------

export const BulkEditOffersPreviewRequestSchema = Type.Object(
  {
    offerIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: MAX_BULK_EDIT_PREVIEW_CHUNK,
        uniqueItems: true,
      }),
    ),
    selectionId: Type.Optional(Type.String({ format: "uuid" })),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: MAX_BULK_EDIT_PREVIEW_CHUNK }),
    ),
  },
  { additionalProperties: false },
);
export type BulkEditOffersPreviewRequest = Static<
  typeof BulkEditOffersPreviewRequestSchema
>;

export const BulkEditOfferPreviewRowSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    listingId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    integrationId: Type.String({ format: "uuid" }),
    integrationName: Type.String(),
    integrationProvider: Type.String(),
    externalOfferId: Type.String(),
    title: Type.String(),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    publicationStatus: Type.Union([Type.String(), Type.Null()]),
    linkedProductName: Type.Union([Type.String(), Type.Null()]),
    linkedVariantSku: Type.Union([Type.String(), Type.Null()]),
    syncStockEnabled: Type.Union([Type.Boolean(), Type.Null()]),
    maxPublishedStock: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    listingUpdatedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    editable: Type.Boolean(),
    nonEditableReason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type BulkEditOfferPreviewRow = Static<
  typeof BulkEditOfferPreviewRowSchema
>;

export const BulkEditOffersPreviewResponseSchema = Type.Object(
  {
    canEditOffers: Type.Boolean(),
    offerMaxStockEnabled: Type.Boolean(),
    totalCount: Type.Integer({ minimum: 0 }),
    rows: Type.Array(BulkEditOfferPreviewRowSchema),
  },
  { additionalProperties: false },
);
export type BulkEditOffersPreviewResponse = Static<
  typeof BulkEditOffersPreviewResponseSchema
>;

export const BulkEditOfferRowInputSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    listingId: Type.String({ format: "uuid" }),
    expectedListingUpdatedAt: Type.String({ format: "date-time" }),
    syncStockEnabled: Type.Optional(Type.Boolean()),
    maxPublishedStock: Type.Optional(
      Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export type BulkEditOfferRowInput = Static<typeof BulkEditOfferRowInputSchema>;

export const BulkEditOffersRequestSchema = Type.Object(
  {
    rows: Type.Array(BulkEditOfferRowInputSchema, {
      minItems: 1,
      maxItems: MAX_BULK_EDIT_SAVE_CHUNK,
    }),
  },
  { additionalProperties: false },
);
export type BulkEditOffersRequest = Static<typeof BulkEditOffersRequestSchema>;

export const BulkEditOfferLatestValuesSchema = Type.Object(
  {
    syncStockEnabled: Type.Boolean(),
    maxPublishedStock: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    listingUpdatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type BulkEditOfferLatestValues = Static<
  typeof BulkEditOfferLatestValuesSchema
>;

export const BulkEditOfferRowResultSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    listingId: Type.String({ format: "uuid" }),
    status: Type.Union([
      Type.Literal("UPDATED"),
      Type.Literal("CONFLICT"),
      Type.Literal("VALIDATION_ERROR"),
    ]),
    error: Type.Optional(Type.String()),
    latestValues: Type.Optional(BulkEditOfferLatestValuesSchema),
  },
  { additionalProperties: false },
);
export type BulkEditOfferRowResult = Static<
  typeof BulkEditOfferRowResultSchema
>;

export const BulkEditOffersResponseSchema = Type.Object(
  {
    replayed: Type.Boolean(),
    updatedCount: Type.Integer({ minimum: 0 }),
    conflictCount: Type.Integer({ minimum: 0 }),
    errorCount: Type.Integer({ minimum: 0 }),
    results: Type.Array(BulkEditOfferRowResultSchema),
  },
  { additionalProperties: false },
);
export type BulkEditOffersResponse = Static<
  typeof BulkEditOffersResponseSchema
>;
