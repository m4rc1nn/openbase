import { Type, type Static } from "@sinclair/typebox";
import {
  BundleComponentInputSchema,
  BundleComponentSummarySchema,
  BundleStockBottleneckSchema,
  ProductVariantKindSchema,
} from "./bundles";
import { CursorPageInfoSchema } from "./common";
import { IsoDateSchema } from "./inventory";

export enum ProductStatus {
  ACTIVE = "ACTIVE",
  ARCHIVED = "ARCHIVED",
}
export const ProductStatusSchema = Type.Enum(ProductStatus);

export enum ProductStockStatus {
  IN_STOCK = "IN_STOCK",
  LOW_STOCK = "LOW_STOCK",
  BELOW_MIN_ALERT = "BELOW_MIN_ALERT",
  OUT_OF_STOCK = "OUT_OF_STOCK",
  PLANNED_INCOMING = "PLANNED_INCOMING",
}
export const ProductStockStatusSchema = Type.Enum(ProductStockStatus);

export enum ProductExpiryFilter {
  NEAR_EXPIRY = "NEAR_EXPIRY",
  EXPIRED = "EXPIRED",
  WITH_EXPIRY = "WITH_EXPIRY",
  NO_EXPIRY = "NO_EXPIRY",
}
export const ProductExpiryFilterSchema = Type.Enum(ProductExpiryFilter);

export enum StorageVariantSort {
  CREATED_AT = "createdAt",
  SELLABLE_ASC = "sellableAsc",
}
export const StorageVariantSortSchema = Type.Enum(StorageVariantSort);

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
    maxPublishedStock: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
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
    maxPublishedStock: Type.Optional(
      Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export type UpdateProductListingRequest = Static<
  typeof UpdateProductListingRequestSchema
>;

export const VARIANT_PARAMETER_KEY_PATTERN = "^[a-z0-9][a-z0-9_-]{0,63}$";
export const VARIANT_PARAMETER_KEY_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const MAX_VARIANT_PARAMETERS = 50;

export const VariantParameterEntrySchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    value: Type.String({ minLength: 1, maxLength: 500 }),
  },
  { additionalProperties: false },
);
export type VariantParameterEntry = Static<typeof VariantParameterEntrySchema>;

export const VariantAttributesSchema = Type.Record(
  Type.String({ minLength: 1, maxLength: 64 }),
  Type.Unknown(),
);
export type VariantAttributes = Record<string, VariantParameterEntry>;

export const VariantParameterRowSchema = Type.Object(
  {
    key: Type.String({
      minLength: 1,
      maxLength: 64,
      pattern: VARIANT_PARAMETER_KEY_PATTERN,
    }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    value: Type.String({ minLength: 1, maxLength: 500 }),
  },
  { additionalProperties: false },
);
export type VariantParameterRow = Static<typeof VariantParameterRowSchema>;

export type VariantAttributesValidationResult =
  | { readonly ok: true; readonly value: VariantAttributes }
  | { readonly ok: false; readonly message: string };

/**
 * Validates and normalizes variant parameters into the canonical
 * `{ [normalizedKey]: { name, value } }` JSONB shape, enforcing unique
 * normalized keys and length bounds. Preserves compatibility when reading or
 * normalizing scalar string/number legacy values into `{ name, value }`.
 */
export function validateAndNormalizeVariantAttributes(
  raw: Record<string, unknown>,
): VariantAttributesValidationResult {
  const entries = Object.entries(raw);
  if (entries.length > MAX_VARIANT_PARAMETERS) {
    return {
      ok: false,
      message: `A variant can have at most ${MAX_VARIANT_PARAMETERS} parameters.`,
    };
  }

  const normalized: VariantAttributes = {};
  const seenKeys = new Set<string>();

  for (const [rawKey, rawEntry] of entries) {
    const key = rawKey.trim().toLowerCase();
    if (!VARIANT_PARAMETER_KEY_REGEX.test(key)) {
      return {
        ok: false,
        message: `Invalid parameter key '${rawKey}'. Keys must match ${VARIANT_PARAMETER_KEY_PATTERN}.`,
      };
    }

    if (seenKeys.has(key)) {
      return {
        ok: false,
        message: `Duplicate variant parameter key '${key}'.`,
      };
    }
    seenKeys.add(key);

    if (
      typeof rawEntry === "object" &&
      rawEntry !== null &&
      !Array.isArray(rawEntry)
    ) {
      const rawName = "name" in rawEntry ? rawEntry.name : undefined;
      const rawValue = "value" in rawEntry ? rawEntry.value : undefined;
      if (typeof rawName !== "string" || typeof rawValue !== "string") {
        return {
          ok: false,
          message: `Parameter '${key}' must specify string 'name' and 'value'.`,
        };
      }
      const name = rawName.trim();
      const value = rawValue.trim();
      if (name.length === 0 || name.length > 120) {
        return {
          ok: false,
          message: `Parameter '${key}' name must be between 1 and 120 characters.`,
        };
      }
      if (value.length === 0 || value.length > 500) {
        return {
          ok: false,
          message: `Parameter '${key}' value must be between 1 and 500 characters.`,
        };
      }
      normalized[key] = { name, value };
      continue;
    }

    if (
      typeof rawEntry === "string" ||
      typeof rawEntry === "number" ||
      typeof rawEntry === "boolean"
    ) {
      const value = String(rawEntry).trim();
      if (value.length === 0 || value.length > 500) {
        return {
          ok: false,
          message: `Parameter '${key}' value must be between 1 and 500 characters.`,
        };
      }
      normalized[key] = { name: rawKey.trim(), value };
      continue;
    }

    return {
      ok: false,
      message: `Parameter '${key}' must be a { name, value } object.`,
    };
  }

  return { ok: true, value: normalized };
}

export const VariantBundleUsageSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    sku: Type.String(),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    componentImageUrls: Type.Optional(Type.Array(Type.String())),
    status: ProductStatusSchema,
    quantity: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type VariantBundleUsage = Static<typeof VariantBundleUsageSchema>;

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
    purchasePriceGross: Type.Union([Type.String(), Type.Null()]),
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
    safetyStock: Type.Optional(Type.Integer({ minimum: 0 })),
    minStockAlert: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    isBelowMinStock: Type.Optional(Type.Boolean()),
    plannedIncomingQuantity: Type.Optional(Type.Integer({ minimum: 0 })),
    plannedDeliveriesCount: Type.Optional(Type.Integer({ minimum: 0 })),
    nextPlannedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    sold7d: Type.Optional(Type.Integer({ minimum: 0 })),
    sold30d: Type.Optional(Type.Integer({ minimum: 0 })),
    daysOfStockLeft: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    lastSoldAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    nearestExpiresAt: Type.Optional(Type.Union([IsoDateSchema, Type.Null()])),
    nearExpiryQuantity: Type.Optional(Type.Integer({ minimum: 0 })),
    listingsCount: Type.Integer(),
    kind: Type.Optional(ProductVariantKindSchema),
    bundleComponents: Type.Optional(Type.Array(BundleComponentSummarySchema)),
    bundleBottleneck: Type.Optional(
      Type.Union([BundleStockBottleneckSchema, Type.Null()]),
    ),
    usedInBundlesCount: Type.Optional(Type.Integer({ minimum: 0 })),
    usedInBundles: Type.Optional(Type.Array(VariantBundleUsageSchema)),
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
    purchasePriceGross: Type.Optional(
      Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    ),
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
    initialStockExpiresAt: Type.Optional(
      Type.Union([IsoDateSchema, Type.Null()]),
    ),
    kind: Type.Optional(ProductVariantKindSchema),
    bundleComponents: Type.Optional(
      Type.Array(BundleComponentInputSchema, { minItems: 1, maxItems: 50 }),
    ),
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
    purchasePriceGross: Type.Optional(
      Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    ),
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
      Type.Integer({ minimum: 1, maximum: 500, default: 50 }),
    ),
    status: Type.Optional(ProductStatusSchema),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    hasLowStock: Type.Optional(Type.Boolean()),
    nearExpiryOnly: Type.Optional(Type.Boolean()),
    expiryStatus: Type.Optional(ProductExpiryFilterSchema),
    stockStatus: Type.Optional(ProductStockStatusSchema),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    kind: Type.Optional(ProductVariantKindSchema),
  },
  { additionalProperties: false },
);
export type ProductListQuery = Static<typeof ProductListQuerySchema>;

export const BulkUpdateProductStatusRequestSchema = Type.Object(
  {
    productIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 500,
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

export const StorageVariantsQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 500, default: 50 }),
    ),
    status: Type.Optional(ProductStatusSchema),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    nearExpiryOnly: Type.Optional(Type.Boolean()),
    expiryStatus: Type.Optional(ProductExpiryFilterSchema),
    stockStatus: Type.Optional(ProductStockStatusSchema),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    sort: Type.Optional(StorageVariantSortSchema),
  },
  { additionalProperties: false },
);
export type StorageVariantsQuery = Static<typeof StorageVariantsQuerySchema>;

export const StorageVariantRowSchema = Type.Composite(
  [
    ProductVariantSchema,
    Type.Object({
      productName: Type.String(),
      productStatus: ProductStatusSchema,
      productCategory: Type.Union([Type.String(), Type.Null()]),
      productImageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
      productVariantCount: Type.Integer({ minimum: 1 }),
      linkedIntegrations: Type.Array(ProductLinkedIntegrationSummarySchema),
    }),
  ],
  { additionalProperties: false },
);
export type StorageVariantRow = Static<typeof StorageVariantRowSchema>;

export const ProductsCatalogSummarySchema = Type.Object(
  {
    nearExpiryProductsCount: Type.Integer({ minimum: 0 }),
    nearExpiryVariantsCount: Type.Integer({ minimum: 0 }),
    belowMinStockVariantsCount: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type ProductsCatalogSummary = Static<
  typeof ProductsCatalogSummarySchema
>;

export const ListStorageVariantsResponseSchema = Type.Object(
  {
    data: Type.Array(StorageVariantRowSchema),
    pageInfo: CursorPageInfoSchema,
    summary: Type.Optional(ProductsCatalogSummarySchema),
  },
  { additionalProperties: false },
);
export type ListStorageVariantsResponse = Static<
  typeof ListStorageVariantsResponseSchema
>;

export const ListProductsResponseSchema = Type.Object(
  {
    data: Type.Array(ProductSummarySchema),
    pageInfo: CursorPageInfoSchema,
    summary: Type.Optional(ProductsCatalogSummarySchema),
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
    productIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: 500,
        uniqueItems: true,
      }),
    ),
    variantIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: 500,
        uniqueItems: true,
      }),
    ),
    selectionId: Type.Optional(Type.String({ format: "uuid" })),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
  },
  { additionalProperties: false },
);
export type BulkEditProductsPreviewRequest = Static<
  typeof BulkEditProductsPreviewRequestSchema
>;

export const BulkEditCoreProductPreviewRowSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    name: Type.String(),
    category: Type.Union([Type.String(), Type.Null()]),
    description: Type.Union([Type.String(), Type.Null()]),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    status: ProductStatusSchema,
    variantCount: Type.Integer({ minimum: 0 }),
    singleVariantId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    singleVariantName: Type.Union([Type.String(), Type.Null()]),
    singleVariantUpdatedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type BulkEditCoreProductPreviewRow = Static<
  typeof BulkEditCoreProductPreviewRowSchema
>;

export const BulkEditProductPreviewRowSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    productStatus: ProductStatusSchema,
    productImageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    variantId: Type.String({ format: "uuid" }),
    variantName: Type.String(),
    variantImageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    vatRate: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    purchasePriceGross: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    priceGross: Type.String(),
    currency: Type.String({ minLength: 3, maxLength: 3 }),
    updatedAt: Type.String({ format: "date-time" }),
    stockOnHand: Type.Union([Type.Integer(), Type.Null()]),
    stockReserved: Type.Union([Type.Integer(), Type.Null()]),
    stockVersion: Type.Union([Type.Integer(), Type.Null()]),
    safetyStock: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    minStockAlert: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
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
    purchaseCostEnabled: Type.Optional(Type.Boolean()),
    totalProductsCount: Type.Optional(Type.Integer({ minimum: 0 })),
    coreProducts: Type.Optional(
      Type.Array(BulkEditCoreProductPreviewRowSchema),
    ),
    rows: Type.Array(BulkEditProductPreviewRowSchema),
  },
  { additionalProperties: false },
);
export type BulkEditProductsPreviewResponse = Static<
  typeof BulkEditProductsPreviewResponseSchema
>;

export const BulkEditCoreProductRowInputSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    expectedUpdatedAt: Type.String({ format: "date-time" }),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    category: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 120 }), Type.Null()]),
    ),
    description: Type.Optional(
      Type.Union([Type.String({ maxLength: 4000 }), Type.Null()]),
    ),
    status: Type.Optional(ProductStatusSchema),
    syncSingleVariantName: Type.Optional(Type.Boolean()),
    expectedSingleVariantUpdatedAt: Type.Optional(
      Type.String({ format: "date-time" }),
    ),
  },
  { additionalProperties: false },
);
export type BulkEditCoreProductRowInput = Static<
  typeof BulkEditCoreProductRowInputSchema
>;

export const BulkEditProductRowInputSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    expectedUpdatedAt: Type.String({ format: "date-time" }),
    variantName: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    sku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    ean: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
    ),
    vatRate: Type.Optional(
      Type.Union([Type.Number({ minimum: 0, maximum: 100 }), Type.Null()]),
    ),
    purchasePriceGross: Type.Optional(
      Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    ),
    priceGross: Type.Optional(Type.Number({ minimum: 0 })),
    currency: Type.Optional(Type.String({ minLength: 3, maxLength: 3 })),
    stockQuantity: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
    ),
    safetyStock: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
    ),
    minStockAlert: Type.Optional(
      Type.Union([
        Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
        Type.Null(),
      ]),
    ),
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
    coreProducts: Type.Optional(
      Type.Array(BulkEditCoreProductRowInputSchema, {
        minItems: 1,
        maxItems: 100,
      }),
    ),
    rows: Type.Optional(
      Type.Array(BulkEditProductRowInputSchema, {
        minItems: 1,
        maxItems: 100,
      }),
    ),
  },
  { additionalProperties: false },
);
export type BulkEditProductsRequest = Static<
  typeof BulkEditProductsRequestSchema
>;

export const BulkEditCoreProductLatestValuesSchema = Type.Object(
  {
    name: Type.String(),
    category: Type.Union([Type.String(), Type.Null()]),
    description: Type.Union([Type.String(), Type.Null()]),
    status: ProductStatusSchema,
    updatedAt: Type.String({ format: "date-time" }),
    singleVariantName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    singleVariantUpdatedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export type BulkEditCoreProductLatestValues = Static<
  typeof BulkEditCoreProductLatestValuesSchema
>;

export const BulkEditCoreProductRowResultSchema = Type.Object(
  {
    productId: Type.String({ format: "uuid" }),
    status: Type.Union([
      Type.Literal("UPDATED"),
      Type.Literal("CONFLICT"),
      Type.Literal("VALIDATION_ERROR"),
    ]),
    error: Type.Optional(Type.String()),
    latestValues: Type.Optional(BulkEditCoreProductLatestValuesSchema),
  },
  { additionalProperties: false },
);
export type BulkEditCoreProductRowResult = Static<
  typeof BulkEditCoreProductRowResultSchema
>;

export const BulkEditProductLatestValuesSchema = Type.Object(
  {
    variantName: Type.Optional(Type.String()),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    vatRate: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    purchasePriceGross: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    priceGross: Type.String(),
    currency: Type.String(),
    updatedAt: Type.String({ format: "date-time" }),
    stockOnHand: Type.Union([Type.Integer(), Type.Null()]),
    stockVersion: Type.Union([Type.Integer(), Type.Null()]),
    safetyStock: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
    minStockAlert: Type.Optional(
      Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    ),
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
    coreProductResults: Type.Optional(
      Type.Array(BulkEditCoreProductRowResultSchema),
    ),
    results: Type.Array(BulkEditProductRowResultSchema),
  },
  { additionalProperties: false },
);
export type BulkEditProductsResponse = Static<
  typeof BulkEditProductsResponseSchema
>;
