import { Type, type Static } from "@sinclair/typebox";
import { CursorPageInfoSchema } from "./common";

export enum OfferLinkFilter {
  ALL = "ALL",
  LINKED = "LINKED",
  UNLINKED = "UNLINKED",
}
export const OfferLinkFilterSchema = Type.Enum(OfferLinkFilter);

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
    lastSyncedStock: Type.Union([Type.Integer(), Type.Null()]),
    lastSyncedVersion: Type.Integer(),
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
    name: Type.String(),
    externalSku: Type.Union([Type.String(), Type.Null()]),
    ean: Type.Union([Type.String(), Type.Null()]),
    priceGross: Type.String(),
    currency: Type.String(),
    availableStock: Type.Integer(),
    publicationStatus: Type.String(),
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

export const MarketplaceOffersQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    linkStatus: Type.Optional(OfferLinkFilterSchema),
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

export const SyncMarketplaceOffersResponseSchema = Type.Object(
  {
    integrationId: Type.String({ format: "uuid" }),
    outboxEventId: Type.String({ format: "uuid" }),
    status: Type.Literal("ENQUEUED"),
  },
  { additionalProperties: false },
);
export type SyncMarketplaceOffersResponse = Static<
  typeof SyncMarketplaceOffersResponseSchema
>;

export const PairMarketplaceOfferRequestSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    syncStockEnabled: Type.Optional(Type.Boolean({ default: true })),
  },
  { additionalProperties: false },
);
export type PairMarketplaceOfferRequest = Static<
  typeof PairMarketplaceOfferRequestSchema
>;

export const AutoPairMarketplaceOffersRequestSchema = Type.Object(
  {
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    matchBySku: Type.Optional(Type.Boolean({ default: true })),
    matchByEan: Type.Optional(Type.Boolean({ default: true })),
    createMissingProducts: Type.Optional(Type.Boolean({ default: false })),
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
