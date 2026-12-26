import { Type, type Static } from "@sinclair/typebox";
import { ProductVariantKindSchema } from "./bundles";
import { CursorPageInfoSchema } from "./common";

export enum OfferLinkFilter {
  ALL = "ALL",
  LINKED = "LINKED",
  UNLINKED = "UNLINKED",
}
export const OfferLinkFilterSchema = Type.Enum(OfferLinkFilter);

export enum OfferSyncStatus {
  SYNCED = "SYNCED",
  PENDING = "PENDING",
  FAILED = "FAILED",
  DISABLED = "DISABLED",
}
export const OfferSyncStatusSchema = Type.Enum(OfferSyncStatus);

export function computeOfferSyncStatus(params: {
  readonly syncStockEnabled: boolean;
  readonly requestedVersion: number;
  readonly lastSyncedVersion: number;
  readonly lastSyncError: string | null;
}): OfferSyncStatus {
  if (!params.syncStockEnabled) {
    return OfferSyncStatus.DISABLED;
  }
  if (params.lastSyncError) {
    return OfferSyncStatus.FAILED;
  }
  if (params.lastSyncedVersion < params.requestedVersion) {
    return OfferSyncStatus.PENDING;
  }
  return OfferSyncStatus.SYNCED;
}

export const MARKETPLACE_OFFER_SYNC_RUN_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
] as const;
export enum MarketplaceOfferSyncRunStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
}
export const MarketplaceOfferSyncRunStatusSchema = Type.Enum(
  MarketplaceOfferSyncRunStatus,
);

export const MarketplaceOfferSyncRunSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    status: MarketplaceOfferSyncRunStatusSchema,
    fetchedCount: Type.Integer(),
    processedCount: Type.Integer(),
    failedCount: Type.Integer(),
    lastProcessedCursor: Type.Union([Type.String(), Type.Null()]),
    startedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    completedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    error: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type MarketplaceOfferSyncRun = Static<
  typeof MarketplaceOfferSyncRunSchema
>;

export const ListMarketplaceOfferSyncRunsResponseSchema = Type.Object(
  {
    data: Type.Array(MarketplaceOfferSyncRunSchema),
  },
  { additionalProperties: false },
);
export type ListMarketplaceOfferSyncRunsResponse = Static<
  typeof ListMarketplaceOfferSyncRunsResponseSchema
>;

export const SyncMarketplaceOffersResponseSchema =
  MarketplaceOfferSyncRunSchema;
export type SyncMarketplaceOffersResponse = MarketplaceOfferSyncRun;

export const MarketplaceOfferLinkedVariantSchema = Type.Object(
  {
    listingId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    syncStockEnabled: Type.Boolean(),
    maxPublishedStock: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    requestedVersion: Type.Integer(),
    lastSyncedStock: Type.Union([Type.Integer(), Type.Null()]),
    lastSyncedVersion: Type.Integer(),
    lastSyncedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    lastSyncError: Type.Union([Type.String(), Type.Null()]),
    syncStatus: OfferSyncStatusSchema,
    kind: Type.Optional(ProductVariantKindSchema),
    purchasePriceGross: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    currency: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);
export type MarketplaceOfferLinkedVariant = Static<
  typeof MarketplaceOfferLinkedVariantSchema
>;

export const MarketplaceOfferSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    integrationName: Type.String(),
    integrationProvider: Type.String(),
    externalOfferId: Type.String(),
    externalUrl: Type.Union([Type.String(), Type.Null()]),
    name: Type.String(),
    externalSku: Type.Union([Type.String(), Type.Null()]),
    ean: Type.Union([Type.String(), Type.Null()]),
    priceGross: Type.String(),
    currency: Type.String(),
    availableStock: Type.Integer(),
    publicationStatus: Type.String(),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    lastFetchedAt: Type.String({ format: "date-time" }),
    linkedVariant: Type.Union([
      MarketplaceOfferLinkedVariantSchema,
      Type.Null(),
    ]),
  },
  { additionalProperties: false },
);
export type MarketplaceOfferSummary = Static<
  typeof MarketplaceOfferSummarySchema
>;

export const MarketplaceOfferDetailSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    integrationName: Type.String(),
    integrationProvider: Type.String(),
    externalOfferId: Type.String(),
    externalUrl: Type.Union([Type.String(), Type.Null()]),
    name: Type.String(),
    externalSku: Type.Union([Type.String(), Type.Null()]),
    ean: Type.Union([Type.String(), Type.Null()]),
    priceGross: Type.String(),
    currency: Type.String(),
    availableStock: Type.Integer(),
    publicationStatus: Type.String(),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    lastFetchedAt: Type.String({ format: "date-time" }),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
    rawData: Type.Record(Type.String(), Type.Unknown()),
    linkedVariant: Type.Union([
      MarketplaceOfferLinkedVariantSchema,
      Type.Null(),
    ]),
  },
  { additionalProperties: false },
);
export type MarketplaceOfferDetail = Static<
  typeof MarketplaceOfferDetailSchema
>;

export const MarketplaceOffersQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 500, default: 50 }),
    ),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    linkStatus: Type.Optional(OfferLinkFilterSchema),
    syncStatus: Type.Optional(OfferSyncStatusSchema),
    publicationStatus: Type.Optional(
      Type.String({ minLength: 1, maxLength: 64 }),
    ),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  },
  { additionalProperties: false },
);
export type MarketplaceOffersQuery = Static<
  typeof MarketplaceOffersQuerySchema
>;

export const ListMarketplaceOffersResponseSchema = Type.Object(
  {
    data: Type.Array(MarketplaceOfferSummarySchema),
    summary: Type.Object(
      {
        total: Type.Integer(),
        linked: Type.Integer(),
        unlinked: Type.Integer(),
        syncPending: Type.Integer(),
        syncFailed: Type.Integer(),
      },
      { additionalProperties: false },
    ),
    pageInfo: CursorPageInfoSchema,
  },
  { additionalProperties: false },
);
export type ListMarketplaceOffersResponse = Static<
  typeof ListMarketplaceOffersResponseSchema
>;

export const PairMarketplaceOfferRequestSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    syncStockEnabled: Type.Optional(Type.Boolean({ default: true })),
    initializeLocalStock: Type.Optional(Type.Boolean({ default: false })),
    idempotencyKey: Type.Optional(
      Type.String({ minLength: 1, maxLength: 128 }),
    ),
  },
  { additionalProperties: false },
);
export type PairMarketplaceOfferRequest = Static<
  typeof PairMarketplaceOfferRequestSchema
>;

export const AutoPairMarketplaceOffersRequestSchema = Type.Object(
  {
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    offerIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
      }),
    ),
    matchBySku: Type.Optional(Type.Boolean({ default: true })),
    matchByEan: Type.Optional(Type.Boolean({ default: true })),
    createMissingProducts: Type.Optional(Type.Boolean({ default: false })),
    initializeLocalStock: Type.Optional(Type.Boolean({ default: true })),
    syncStockEnabled: Type.Optional(Type.Boolean({ default: true })),
  },
  { additionalProperties: false },
);
export type AutoPairMarketplaceOffersRequest = Static<
  typeof AutoPairMarketplaceOffersRequestSchema
>;

export const AutoPairConflictSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    externalOfferId: Type.String(),
    offerName: Type.String(),
    reason: Type.String(),
  },
  { additionalProperties: false },
);
export type AutoPairConflict = Static<typeof AutoPairConflictSchema>;

export const AutoPairMarketplaceOffersResponseSchema = Type.Object(
  {
    evaluatedCount: Type.Integer(),
    pairedBySku: Type.Integer(),
    pairedByEan: Type.Integer(),
    createdProducts: Type.Integer(),
    skippedAlreadyLinked: Type.Integer(),
    unmatchedCount: Type.Integer(),
    conflictCount: Type.Integer(),
    conflicts: Type.Array(AutoPairConflictSchema),
  },
  { additionalProperties: false },
);
export type AutoPairMarketplaceOffersResponse = Static<
  typeof AutoPairMarketplaceOffersResponseSchema
>;

export const BulkUnpairMarketplaceOffersRequestSchema = Type.Object(
  {
    offerIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type BulkUnpairMarketplaceOffersRequest = Static<
  typeof BulkUnpairMarketplaceOffersRequestSchema
>;

export const BulkUnpairOfferResultSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    status: Type.Union([
      Type.Literal("UNPAIRED"),
      Type.Literal("NOT_LINKED"),
      Type.Literal("NOT_FOUND"),
    ]),
  },
  { additionalProperties: false },
);
export type BulkUnpairOfferResult = Static<typeof BulkUnpairOfferResultSchema>;

export const BulkUnpairMarketplaceOffersResponseSchema = Type.Object(
  {
    unpairedCount: Type.Integer(),
    skippedCount: Type.Integer(),
    results: Type.Array(BulkUnpairOfferResultSchema),
  },
  { additionalProperties: false },
);
export type BulkUnpairMarketplaceOffersResponse = Static<
  typeof BulkUnpairMarketplaceOffersResponseSchema
>;

export const BulkPairMarketplaceOffersRequestSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    offerIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    syncStockEnabled: Type.Optional(Type.Boolean({ default: true })),
    initializeLocalStockFromOfferId: Type.Optional(
      Type.String({ format: "uuid" }),
    ),
    idempotencyKey: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false },
);
export type BulkPairMarketplaceOffersRequest = Static<
  typeof BulkPairMarketplaceOffersRequestSchema
>;

export const BulkPairOfferResultStatusSchema = Type.Union([
  Type.Literal("linked"),
  Type.Literal("already_linked"),
  Type.Literal("conflict"),
  Type.Literal("failed"),
]);
export type BulkPairOfferResultStatus = Static<
  typeof BulkPairOfferResultStatusSchema
>;

export const BulkPairOfferResultSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    status: BulkPairOfferResultStatusSchema,
    listingId: Type.Optional(Type.String({ format: "uuid" })),
    reason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type BulkPairOfferResult = Static<typeof BulkPairOfferResultSchema>;

export const BulkPairMarketplaceOffersResponseSchema = Type.Object(
  {
    linkedCount: Type.Integer(),
    alreadyLinkedCount: Type.Integer(),
    conflictCount: Type.Integer(),
    failedCount: Type.Integer(),
    stockInitialized: Type.Boolean(),
    initializedFromOfferId: Type.Optional(Type.String({ format: "uuid" })),
    results: Type.Array(BulkPairOfferResultSchema),
  },
  { additionalProperties: false },
);
export type BulkPairMarketplaceOffersResponse = Static<
  typeof BulkPairMarketplaceOffersResponseSchema
>;
