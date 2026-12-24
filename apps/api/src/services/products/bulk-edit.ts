import { createHash } from "node:crypto";
import {
  and,
  asc,
  eq,
  inArray,
  inventoryLevels,
  isNull,
  productBulkEdits,
  products,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  BulkEditEntityType,
  ProductStatus,
  ProductVariantKind,
  type BulkEditCoreProductPreviewRow,
  type BulkEditCoreProductRowResult,
  type BulkEditProductPreviewRow,
  type BulkEditProductRowResult,
  type BulkEditProductsPreviewRequest,
  type BulkEditProductsPreviewResponse,
  type BulkEditProductsRequest,
  type BulkEditProductsResponse,
  type BulkUpdateProductStatusRequest,
  type BulkUpdateProductStatusResponse,
  type FeatureFlags,
} from "@openbase/contracts";
import {
  ForbiddenError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../../lib/inventory/errors";
import { resolveSelectionEntityIds } from "../bulk-edit/selections.service";
import { processCoreProductBulkEditRow } from "./bulk-edit-core";
import { processVariantBulkEditRow } from "./bulk-edit-variants";
import { hydrateProductSummaries } from "./hydration";

function isBulkEditProductsResponse(
  value: unknown,
): value is BulkEditProductsResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "results" in value &&
    Array.isArray(value.results) &&
    "updatedCount" in value
  );
}

export async function bulkUpdateProductStatusOperation(
  db: DbClient,
  auth: AuthContext,
  input: BulkUpdateProductStatusRequest,
): Promise<BulkUpdateProductStatusResponse> {
  const updatedRows = await db.transaction(async (tx) => {
    const now = new Date();
    return tx
      .update(products)
      .set({
        status: input.status,
        updatedAt: now,
      })
      .where(
        and(
          eq(products.accountId, auth.accountId),
          inArray(products.id, input.productIds),
          isNull(products.deletedAt),
        ),
      )
      .returning();
  });

  const hydrated = await hydrateProductSummaries(
    db,
    auth.accountId,
    updatedRows,
  );

  return {
    updatedCount: hydrated.length,
    products: hydrated,
  };
}

export async function previewBulkEditProductsOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  auth: AuthContext,
  input: BulkEditProductsPreviewRequest,
): Promise<BulkEditProductsPreviewResponse> {
  const canEditCatalog = auth.scopes.includes("products:write");
  const canEditStock = auth.scopes.includes("inventory:write");
  const canReadStock = canEditStock || auth.scopes.includes("inventory:read");
  const featureFlags = getFeatureFlags();

  const resolved = await resolveSelectionEntityIds(
    db,
    auth,
    BulkEditEntityType.PRODUCTS,
    input.productIds,
    input.selectionId,
    input.offset,
    input.limit,
  );

  if (resolved.ids.length === 0) {
    return {
      canEditCatalog,
      canEditStock,
      purchaseCostEnabled: featureFlags.purchaseCost,
      totalProductsCount: resolved.totalCount,
      coreProducts: [],
      rows: [],
    };
  }

  const productRows = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.accountId, auth.accountId),
        inArray(products.id, [...resolved.ids]),
        isNull(products.deletedAt),
      ),
    )
    .orderBy(asc(products.name));

  if (productRows.length === 0) {
    return {
      canEditCatalog,
      canEditStock,
      purchaseCostEnabled: featureFlags.purchaseCost,
      totalProductsCount: resolved.totalCount,
      coreProducts: [],
      rows: [],
    };
  }

  const variantConditions = [
    eq(productVariants.accountId, auth.accountId),
    inArray(
      productVariants.productId,
      productRows.map((p) => p.id),
    ),
    eq(productVariants.kind, ProductVariantKind.STANDARD),
    isNull(productVariants.deletedAt),
  ];
  if (input.variantIds && input.variantIds.length > 0) {
    variantConditions.push(inArray(productVariants.id, input.variantIds));
  }

  const productById = new Map(productRows.map((p) => [p.id, p]));
  const variantRows = await db
    .select()
    .from(productVariants)
    .where(and(...variantConditions))
    .orderBy(asc(productVariants.sku));

  const variantsByProductId = new Map<
    string,
    (typeof productVariants.$inferSelect)[]
  >();
  for (const v of variantRows) {
    const list = variantsByProductId.get(v.productId) ?? [];
    list.push(v);
    variantsByProductId.set(v.productId, list);
  }

  const variantIds = variantRows.map((v) => v.id);
  const levelByVariantId = new Map<
    string,
    {
      onHand: number;
      reserved: number;
      stockVersion: number;
      safetyStock: number;
      minStockAlert: number | null;
    }
  >();

  if (canReadStock && variantIds.length > 0) {
    const levelRows = await db
      .select({
        variantId: inventoryLevels.variantId,
        onHand: inventoryLevels.onHand,
        reserved: inventoryLevels.reserved,
        stockVersion: inventoryLevels.stockVersion,
        safetyStock: inventoryLevels.safetyStock,
        minStockAlert: inventoryLevels.minStockAlert,
      })
      .from(inventoryLevels)
      .where(
        and(
          eq(inventoryLevels.accountId, auth.accountId),
          inArray(inventoryLevels.variantId, variantIds),
        ),
      );
    for (const lvl of levelRows) {
      levelByVariantId.set(lvl.variantId, lvl);
    }
  }

  const coreProducts: BulkEditCoreProductPreviewRow[] = productRows
    .filter((p) => (variantsByProductId.get(p.id)?.length ?? 0) > 0)
    .map((p) => {
      const pVariants = variantsByProductId.get(p.id) ?? [];
      const single = pVariants.length === 1 ? pVariants[0] : undefined;
      return {
        productId: p.id,
        name: p.name,
        category: p.category,
        description: p.description,
        imageUrl: p.imageUrl ?? single?.imageUrl ?? null,
        status:
          p.status === ProductStatus.ARCHIVED
            ? ProductStatus.ARCHIVED
            : ProductStatus.ACTIVE,
        variantCount: pVariants.length,
        singleVariantId: single ? single.id : null,
        singleVariantName: single ? single.name : null,
        singleVariantUpdatedAt: single ? single.updatedAt.toISOString() : null,
        updatedAt: p.updatedAt.toISOString(),
      };
    });

  const rows: BulkEditProductPreviewRow[] = variantRows.map((v) => {
    const product = productById.get(v.productId);
    const level = levelByVariantId.get(v.id);
    return {
      productId: v.productId,
      productName: product?.name ?? v.name,
      productStatus:
        product?.status === ProductStatus.ARCHIVED
          ? ProductStatus.ARCHIVED
          : ProductStatus.ACTIVE,
      productImageUrl: product?.imageUrl ?? null,
      variantId: v.id,
      variantName: v.name,
      variantImageUrl: v.imageUrl ?? null,
      sku: v.sku,
      ean: v.ean,
      vatRate: v.vatRate,
      purchasePriceGross: featureFlags.purchaseCost
        ? v.purchasePriceGross
        : null,
      priceGross: v.priceGross,
      currency: v.currency,
      updatedAt: v.updatedAt.toISOString(),
      stockOnHand: canReadStock ? (level?.onHand ?? 0) : null,
      stockReserved: canReadStock ? (level?.reserved ?? 0) : null,
      stockVersion: canReadStock ? (level?.stockVersion ?? 0) : null,
      safetyStock: canReadStock ? (level?.safetyStock ?? 0) : null,
      minStockAlert: canReadStock ? (level?.minStockAlert ?? null) : null,
    };
  });

  return {
    canEditCatalog,
    canEditStock,
    purchaseCostEnabled: featureFlags.purchaseCost,
    totalProductsCount: resolved.totalCount,
    coreProducts,
    rows,
  };
}

export async function bulkEditProductsOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  auth: AuthContext,
  input: BulkEditProductsRequest,
  idempotencyKey?: string,
): Promise<BulkEditProductsResponse> {
  const coreProductInputs = input.coreProducts ?? [];
  const variantInputs = input.rows ?? [];

  if (coreProductInputs.length === 0 && variantInputs.length === 0) {
    throw new UnprocessableEntityError(
      "At least one product or variant row must be provided.",
    );
  }

  const hasCoreEdit = coreProductInputs.some(
    (p) =>
      p.name !== undefined ||
      p.category !== undefined ||
      p.description !== undefined ||
      p.status !== undefined,
  );
  const hasVariantCatalogEdit = variantInputs.some(
    (r) =>
      r.variantName !== undefined ||
      r.sku !== undefined ||
      r.ean !== undefined ||
      r.vatRate !== undefined ||
      r.purchasePriceGross !== undefined ||
      r.priceGross !== undefined ||
      r.currency !== undefined,
  );
  const hasStockEdit = variantInputs.some(
    (r) =>
      r.stockQuantity !== undefined ||
      r.safetyStock !== undefined ||
      r.minStockAlert !== undefined,
  );
  const hasPurchaseCostEdit = variantInputs.some(
    (r) => r.purchasePriceGross !== undefined,
  );

  if (!hasCoreEdit && !hasVariantCatalogEdit && !hasStockEdit) {
    throw new UnprocessableEntityError(
      "At least one editable field must be provided.",
    );
  }
  if (
    (hasCoreEdit || hasVariantCatalogEdit) &&
    !auth.scopes.includes("products:write")
  ) {
    throw new ForbiddenError(
      "Missing required permission 'products:write' for catalog edits.",
    );
  }
  if (hasStockEdit && !auth.scopes.includes("inventory:write")) {
    throw new ForbiddenError(
      "Missing required permission 'inventory:write' for stock edits.",
    );
  }
  if (hasPurchaseCostEdit && !getFeatureFlags().purchaseCost) {
    throw new ForbiddenError(
      "Purchase cost editing is disabled by configuration.",
    );
  }
  if (
    hasStockEdit &&
    variantInputs.some(
      (r) =>
        (r.stockQuantity !== undefined ||
          r.safetyStock !== undefined ||
          r.minStockAlert !== undefined) &&
        r.expectedStockVersion === undefined,
    )
  ) {
    throw new UnprocessableEntityError(
      "expectedStockVersion is required when editing stock, safety stock, or minimum stock alert.",
    );
  }

  const requestHash = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");

  if (idempotencyKey) {
    const [existing] = await db
      .select()
      .from(productBulkEdits)
      .where(
        and(
          eq(productBulkEdits.accountId, auth.accountId),
          eq(productBulkEdits.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new UnprocessableEntityError(
          "Idempotency-Key has already been used with a different bulk edit payload.",
        );
      }
      if (isBulkEditProductsResponse(existing.responsePayload)) {
        return {
          ...existing.responsePayload,
          replayed: true,
        };
      }
    }
  }

  const coreProductResults: BulkEditCoreProductRowResult[] = [];
  const results: BulkEditProductRowResult[] = [];
  let updatedCount = 0;
  let conflictCount = 0;
  let errorCount = 0;

  for (const coreRow of coreProductInputs) {
    const res = await processCoreProductBulkEditRow(db, auth, coreRow);
    coreProductResults.push(res);
    if (res.status === "UPDATED") updatedCount += 1;
    else if (res.status === "CONFLICT") conflictCount += 1;
    else errorCount += 1;
  }

  for (const variantRow of variantInputs) {
    const res = await processVariantBulkEditRow(db, auth, variantRow, {
      reason: input.reason,
      hasStockEditInBatch: hasStockEdit,
    });
    results.push(res);
    if (res.status === "UPDATED") updatedCount += 1;
    else if (res.status === "CONFLICT") conflictCount += 1;
    else errorCount += 1;
  }

  const response: BulkEditProductsResponse = {
    replayed: false,
    updatedCount,
    conflictCount,
    errorCount,
    ...(coreProductResults.length > 0 ? { coreProductResults } : {}),
    results,
  };

  if (idempotencyKey) {
    try {
      await db.insert(productBulkEdits).values({
        accountId: auth.accountId,
        idempotencyKey,
        requestHash,
        responsePayload: response,
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        const [concurrent] = await db
          .select()
          .from(productBulkEdits)
          .where(
            and(
              eq(productBulkEdits.accountId, auth.accountId),
              eq(productBulkEdits.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);
        if (
          concurrent &&
          concurrent.requestHash === requestHash &&
          isBulkEditProductsResponse(concurrent.responsePayload)
        ) {
          return { ...concurrent.responsePayload, replayed: true };
        }
      }
      throw err;
    }
  }

  return response;
}
