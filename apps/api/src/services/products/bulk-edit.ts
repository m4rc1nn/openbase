import { createHash } from "node:crypto";
import {
  and,
  applyStockAdjustmentInTx,
  asc,
  eq,
  inArray,
  InventoryDomainError,
  inventoryLevels,
  isNull,
  productBulkEdits,
  products,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  ProductStatus,
  type BulkEditProductLatestValues,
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
import { hydrateProductSummaries } from "./hydration";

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

  const productRows = await db
    .select({
      id: products.id,
      name: products.name,
      status: products.status,
    })
    .from(products)
    .where(
      and(
        eq(products.accountId, auth.accountId),
        inArray(products.id, input.productIds),
        isNull(products.deletedAt),
      ),
    )
    .orderBy(asc(products.name));

  if (productRows.length === 0) {
    return {
      canEditCatalog,
      canEditStock,
      rows: [],
    };
  }

  const productById = new Map(productRows.map((p) => [p.id, p]));
  const variantRows = await db
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, auth.accountId),
        inArray(
          productVariants.productId,
          productRows.map((p) => p.id),
        ),
        isNull(productVariants.deletedAt),
      ),
    )
    .orderBy(asc(productVariants.sku));

  const variantIds = variantRows.map((v) => v.id);
  const levelByVariantId = new Map<
    string,
    { onHand: number; reserved: number; stockVersion: number }
  >();

  if (canReadStock && variantIds.length > 0) {
    const levelRows = await db
      .select({
        variantId: inventoryLevels.variantId,
        onHand: inventoryLevels.onHand,
        reserved: inventoryLevels.reserved,
        stockVersion: inventoryLevels.stockVersion,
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
      variantId: v.id,
      variantName: v.name,
      sku: v.sku,
      ean: v.ean,
      priceGross: v.priceGross,
      currency: v.currency,
      updatedAt: v.updatedAt.toISOString(),
      stockOnHand: canReadStock ? (level?.onHand ?? 0) : null,
      stockReserved: canReadStock ? (level?.reserved ?? 0) : null,
      stockVersion: canReadStock ? (level?.stockVersion ?? 0) : null,
    };
  });

  return {
    canEditCatalog,
    canEditStock,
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
  const hasCatalogEdit = input.rows.some(
    (r) =>
      r.sku !== undefined ||
      r.ean !== undefined ||
      r.priceGross !== undefined ||
      r.currency !== undefined,
  );
  const hasStockEdit = input.rows.some((r) => r.stockQuantity !== undefined);

  if (!hasCatalogEdit && !hasStockEdit) {
    throw new UnprocessableEntityError(
      "At least one editable field must be provided.",
    );
  }
  if (hasCatalogEdit && !auth.scopes.includes("products:write")) {
    throw new ForbiddenError(
      "Missing required permission 'products:write' for catalog edits.",
    );
  }
  if (hasStockEdit && !auth.scopes.includes("inventory:write")) {
    throw new ForbiddenError(
      "Missing required permission 'inventory:write' for stock edits.",
    );
  }
  if (
    hasStockEdit &&
    input.rows.some(
      (r) =>
        r.stockQuantity !== undefined && r.expectedStockVersion === undefined,
    )
  ) {
    throw new UnprocessableEntityError(
      "expectedStockVersion is required when editing stockQuantity.",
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
      return {
        ...existing.responsePayload,
        replayed: true,
      };
    }
  }

  class RowConflictError extends Error {
    constructor(
      readonly conflictFields: ("CATALOG" | "STOCK")[],
      message: string,
    ) {
      super(message);
    }
  }

  class RowValidationError extends Error {}

  const loadLatestValues = async (
    productId: string,
    variantId: string,
  ): Promise<BulkEditProductLatestValues | undefined> => {
    const [variant] = await db
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          eq(productVariants.productId, productId),
          eq(productVariants.id, variantId),
          isNull(productVariants.deletedAt),
        ),
      )
      .limit(1);
    if (!variant) return undefined;

    let stockOnHand: number | null = null;
    let stockVersion: number | null = null;
    if (hasStockEdit) {
      const [lvl] = await db
        .select({
          onHand: inventoryLevels.onHand,
          stockVersion: inventoryLevels.stockVersion,
        })
        .from(inventoryLevels)
        .where(
          and(
            eq(inventoryLevels.accountId, auth.accountId),
            eq(inventoryLevels.variantId, variantId),
          ),
        )
        .limit(1);
      stockOnHand = lvl?.onHand ?? 0;
      stockVersion = lvl?.stockVersion ?? 0;
    }

    return {
      sku: variant.sku,
      ean: variant.ean,
      priceGross: variant.priceGross,
      currency: variant.currency,
      updatedAt: variant.updatedAt.toISOString(),
      stockOnHand,
      stockVersion,
    };
  };

  const results: BulkEditProductRowResult[] = [];
  let updatedCount = 0;
  let conflictCount = 0;
  let errorCount = 0;

  for (const row of input.rows) {
    try {
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              eq(productVariants.productId, row.productId),
              eq(productVariants.id, row.variantId),
              isNull(productVariants.deletedAt),
            ),
          )
          .for("update");

        if (!existing) {
          throw new RowValidationError(`Variant '${row.variantId}' not found.`);
        }

        const rowHasCatalog =
          row.sku !== undefined ||
          row.ean !== undefined ||
          row.priceGross !== undefined ||
          row.currency !== undefined;

        if (rowHasCatalog) {
          if (existing.updatedAt.toISOString() !== row.expectedUpdatedAt) {
            throw new RowConflictError(
              ["CATALOG"],
              "Product variant was modified by another operation.",
            );
          }

          await tx
            .update(productVariants)
            .set({
              sku: row.sku ?? existing.sku,
              ean: row.ean === undefined ? existing.ean : row.ean,
              priceGross:
                row.priceGross !== undefined
                  ? row.priceGross.toFixed(2)
                  : existing.priceGross,
              currency: row.currency ?? existing.currency,
              updatedAt: new Date(),
            })
            .where(eq(productVariants.id, existing.id));
        }

        if (row.stockQuantity !== undefined) {
          if (existing.kind === "BUNDLE") {
            throw new RowValidationError(
              "Stock for a set is calculated automatically from its components.",
            );
          }
          try {
            await applyStockAdjustmentInTx(tx, {
              accountId: auth.accountId,
              actorId: auth.actorId,
              actorType: auth.actorType,
              input: {
                mode: "SET",
                variantId: row.variantId,
                quantity: row.stockQuantity,
                expectedStockVersion: row.expectedStockVersion ?? 0,
                reason: input.reason ?? "Spreadsheet bulk edit",
              },
            });
          } catch (err) {
            if (
              err instanceof InventoryDomainError &&
              err.code === "STOCK_VERSION_CONFLICT"
            ) {
              throw new RowConflictError(["STOCK"], err.message);
            }
            if (err instanceof InventoryDomainError) {
              throw new RowValidationError(err.message);
            }
            throw err;
          }
        }
      });

      const latestValues = await loadLatestValues(row.productId, row.variantId);
      updatedCount += 1;
      results.push({
        productId: row.productId,
        variantId: row.variantId,
        status: "UPDATED",
        latestValues,
      });
    } catch (err) {
      const latestValues = await loadLatestValues(row.productId, row.variantId);
      if (err instanceof RowConflictError) {
        conflictCount += 1;
        results.push({
          productId: row.productId,
          variantId: row.variantId,
          status: "CONFLICT",
          conflictFields: err.conflictFields,
          error: err.message,
          latestValues,
        });
      } else if (err instanceof RowValidationError) {
        errorCount += 1;
        results.push({
          productId: row.productId,
          variantId: row.variantId,
          status: "VALIDATION_ERROR",
          error: err.message,
          latestValues,
        });
      } else if (isPgUniqueViolation(err)) {
        errorCount += 1;
        results.push({
          productId: row.productId,
          variantId: row.variantId,
          status: "VALIDATION_ERROR",
          error: "A variant with that SKU already exists.",
          latestValues,
        });
      } else {
        errorCount += 1;
        results.push({
          productId: row.productId,
          variantId: row.variantId,
          status: "VALIDATION_ERROR",
          error: err instanceof Error ? err.message : String(err),
          latestValues,
        });
      }
    }
  }

  const response: BulkEditProductsResponse = {
    replayed: false,
    updatedCount,
    conflictCount,
    errorCount,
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
        if (concurrent && concurrent.requestHash === requestHash) {
          return { ...concurrent.responsePayload, replayed: true };
        }
      }
      throw err;
    }
  }

  return response;
}
