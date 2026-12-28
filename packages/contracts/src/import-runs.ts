import { Type, type Static } from "@sinclair/typebox";

export const IMPORT_RUN_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "PARTIALLY_COMPLETED",
  "FAILED",
] as const;
export enum ImportRunStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  PARTIALLY_COMPLETED = "PARTIALLY_COMPLETED",
  FAILED = "FAILED",
}
export const ImportRunStatusSchema = Type.Enum(ImportRunStatus);

export const SKU_MAPPING_POLICIES = [
  "GENERATE_INTERNAL",
  "USE_EXTERNAL_ID_AS_SKU",
] as const;
export enum SkuMappingPolicy {
  GENERATE_INTERNAL = "GENERATE_INTERNAL",
  USE_EXTERNAL_ID_AS_SKU = "USE_EXTERNAL_ID_AS_SKU",
}
export const SkuMappingPolicySchema = Type.Enum(SkuMappingPolicy);

export const ImportRunConflictSchema = Type.Object(
  {
    type: Type.Union([
      Type.Literal("STOCK_CONFLICT"),
      Type.Literal("STOCK_DISCREPANCY"),
      Type.Literal("OFFER_ERROR"),
    ]),
    externalOfferId: Type.Optional(Type.String()),
    variantId: Type.Optional(Type.String()),
    sku: Type.Optional(Type.String()),
    message: Type.String(),
    details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type ImportRunConflict = Static<typeof ImportRunConflictSchema>;

export const ImportRunSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    importInitialStock: Type.Boolean(),
    skuMappingPolicy: SkuMappingPolicySchema,
    status: ImportRunStatusSchema,
    totalOffers: Type.Integer(),
    processedOffers: Type.Integer(),
    createdProducts: Type.Integer(),
    createdVariants: Type.Integer(),
    linkedListings: Type.Integer(),
    skippedOffers: Type.Integer(),
    failedOffers: Type.Integer(),
    conflictCount: Type.Integer(),
    lastProcessedOffset: Type.Integer(),
    conflicts: Type.Array(ImportRunConflictSchema),
    errorSummary: Type.Union([Type.String(), Type.Null()]),
    startedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    completedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type ImportRun = Static<typeof ImportRunSchema>;

export const StartImportOffersRequestSchema = Type.Object(
  {
    importInitialStock: Type.Optional(Type.Boolean({ default: true })),
    skuMappingPolicy: Type.Optional(SkuMappingPolicySchema),
  },
  { additionalProperties: false },
);
export type StartImportOffersRequest = Static<
  typeof StartImportOffersRequestSchema
>;

export const ListImportRunsResponseSchema = Type.Object(
  {
    data: Type.Array(ImportRunSchema),
  },
  { additionalProperties: false },
);
export type ListImportRunsResponse = Static<
  typeof ListImportRunsResponseSchema
>;
