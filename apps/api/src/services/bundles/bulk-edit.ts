import { createHash } from "node:crypto";
import {
  and,
  asc,
  auditLogs,
  eq,
  inArray,
  isNull,
  productBulkEdits,
  productBundleComponents,
  products,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import { Value } from "@sinclair/typebox/value";
import {
  BulkEditEntityType,
  BulkEditSetsResponseSchema,
  ProductStatus,
  ProductVariantKind,
  type BulkEditSetLatestValues,
  type BulkEditSetPreviewRow,
  type BulkEditSetRowResult,
  type BulkEditSetsPreviewRequest,
  type BulkEditSetsPreviewResponse,
  type BulkEditSetsRequest,
  type BulkEditSetsResponse,
} from "@openbase/contracts";
import {
  ForbiddenError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../../lib/inventory/errors";
import { resolveSelectionEntityIds } from "../bulk-edit/selections.service";

function isBulkEditSetsResponse(value: unknown): value is BulkEditSetsResponse {
  return Value.Check(BulkEditSetsResponseSchema, value);
}

class SetRowConflictError extends Error {}
class SetRowValidationError extends Error {}

const PRODUCT_STATUS_MAP: Readonly<
  Record<(typeof products.$inferSelect)["status"], ProductStatus>
> = {
  ACTIVE: ProductStatus.ACTIVE,
  ARCHIVED: ProductStatus.ARCHIVED,
};

function toProductStatus(
  raw: (typeof products.$inferSelect)["status"],
): ProductStatus {
  return PRODUCT_STATUS_MAP[raw];
}

export async function previewBulkEditSetsOperation(
  db: DbClient,
  auth: AuthContext,
  input: BulkEditSetsPreviewRequest,
): Promise<BulkEditSetsPreviewResponse> {
  const canEditCatalog = auth.scopes.includes("products:write");
  const resolved = await resolveSelectionEntityIds(
    db,
    auth,
    BulkEditEntityType.SETS,
    input.productIds,
    input.selectionId,
    input.offset,
    input.limit,
  );

  if (resolved.ids.length === 0) {
    return {
      canEditCatalog,
      totalCount: resolved.totalCount,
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
      totalCount: resolved.totalCount,
      rows: [],
    };
  }

  const bundleVariants = await db
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, auth.accountId),
        inArray(
          productVariants.productId,
          productRows.map((p) => p.id),
        ),
        eq(productVariants.kind, ProductVariantKind.BUNDLE),
        isNull(productVariants.deletedAt),
      ),
    )
    .orderBy(asc(productVariants.sku));

  const variantsByProductId = new Map<
    string,
    (typeof productVariants.$inferSelect)[]
  >();
  for (const v of bundleVariants) {
    const list = variantsByProductId.get(v.productId) ?? [];
    list.push(v);
    variantsByProductId.set(v.productId, list);
  }

  const bundleVariantIds = bundleVariants.map((v) => v.id);
  const compRows =
    bundleVariantIds.length > 0
      ? await db
          .select({
            bundleVariantId: productBundleComponents.bundleVariantId,
            componentImageUrl: productVariants.imageUrl,
            productImageUrl: products.imageUrl,
          })
          .from(productBundleComponents)
          .innerJoin(
            productVariants,
            and(
              eq(productVariants.accountId, productBundleComponents.accountId),
              eq(
                productVariants.id,
                productBundleComponents.componentVariantId,
              ),
            ),
          )
          .innerJoin(
            products,
            and(
              eq(products.accountId, productVariants.accountId),
              eq(products.id, productVariants.productId),
            ),
          )
          .where(
            and(
              eq(productBundleComponents.accountId, auth.accountId),
              inArray(
                productBundleComponents.bundleVariantId,
                bundleVariantIds,
              ),
            ),
          )
          .orderBy(asc(productBundleComponents.sortOrder))
      : [];

  const compCountByVariantId = new Map<string, number>();
  const compImagesByVariantId = new Map<string, string[]>();
  for (const c of compRows) {
    compCountByVariantId.set(
      c.bundleVariantId,
      (compCountByVariantId.get(c.bundleVariantId) ?? 0) + 1,
    );
    const img = c.componentImageUrl ?? c.productImageUrl;
    if (img) {
      const list = compImagesByVariantId.get(c.bundleVariantId) ?? [];
      if (list.length < 4 && !list.includes(img)) {
        list.push(img);
        compImagesByVariantId.set(c.bundleVariantId, list);
      }
    }
  }

  const rows: BulkEditSetPreviewRow[] = [];
  for (const p of productRows) {
    const productBundleVariants = variantsByProductId.get(p.id) ?? [];
    for (const v of productBundleVariants) {
      rows.push({
        productId: p.id,
        variantId: v.id,
        name: p.name,
        sku: v.sku,
        ean: v.ean,
        status: toProductStatus(p.status),
        imageUrl: p.imageUrl ?? v.imageUrl ?? null,
        componentImageUrls: compImagesByVariantId.get(v.id) ?? [],
        componentsCount: compCountByVariantId.get(v.id) ?? 0,
        updatedAt: p.updatedAt.toISOString(),
        variantUpdatedAt: v.updatedAt.toISOString(),
      });
    }
  }

  return {
    canEditCatalog,
    totalCount: resolved.totalCount,
    rows,
  };
}

export async function bulkEditSetsOperation(
  db: DbClient,
  auth: AuthContext,
  input: BulkEditSetsRequest,
  idempotencyKey?: string,
): Promise<BulkEditSetsResponse> {
  if (!auth.scopes.includes("products:write")) {
    throw new ForbiddenError(
      "Missing required permission 'products:write' for set edits.",
    );
  }

  const hasAnyField = input.rows.some(
    (r) =>
      r.name !== undefined ||
      r.sku !== undefined ||
      r.ean !== undefined ||
      r.status !== undefined,
  );
  if (!hasAnyField) {
    throw new UnprocessableEntityError(
      "At least one editable set field must be provided.",
    );
  }

  const scopedKey = idempotencyKey ? `sets:${idempotencyKey}` : undefined;
  const requestHash = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");

  if (scopedKey) {
    const [existing] = await db
      .select()
      .from(productBulkEdits)
      .where(
        and(
          eq(productBulkEdits.accountId, auth.accountId),
          eq(productBulkEdits.idempotencyKey, scopedKey),
        ),
      )
      .limit(1);

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new UnprocessableEntityError(
          "Idempotency-Key has already been used with a different bulk edit payload.",
        );
      }
      const cached: unknown = existing.responsePayload;
      if (isBulkEditSetsResponse(cached)) {
        return {
          ...cached,
          replayed: true,
        };
      }
    }
  }

  const loadLatestValues = async (
    productId: string,
    variantId: string,
  ): Promise<BulkEditSetLatestValues | undefined> => {
    const [product] = await db
      .select()
      .from(products)
      .where(
        and(
          eq(products.accountId, auth.accountId),
          eq(products.id, productId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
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
    if (!product || !variant) return undefined;
    return {
      name: product.name,
      sku: variant.sku,
      ean: variant.ean,
      status: toProductStatus(product.status),
      updatedAt: product.updatedAt.toISOString(),
      variantUpdatedAt: variant.updatedAt.toISOString(),
    };
  };

  const results: BulkEditSetRowResult[] = [];
  let updatedCount = 0;
  let conflictCount = 0;
  let errorCount = 0;

  for (const row of input.rows) {
    try {
      const latestValues = await db.transaction(async (tx) => {
        const [product] = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.accountId, auth.accountId),
              eq(products.id, row.productId),
              isNull(products.deletedAt),
            ),
          )
          .for("update");

        const [variant] = await tx
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              eq(productVariants.productId, row.productId),
              eq(productVariants.id, row.variantId),
              eq(productVariants.kind, ProductVariantKind.BUNDLE),
              isNull(productVariants.deletedAt),
            ),
          )
          .for("update");

        if (!product || !variant) {
          throw new SetRowValidationError(`Set '${row.productId}' not found.`);
        }

        if (
          product.updatedAt.toISOString() !== row.expectedUpdatedAt ||
          variant.updatedAt.toISOString() !== row.expectedVariantUpdatedAt
        ) {
          throw new SetRowConflictError(
            "Set was modified by another operation.",
          );
        }

        const nextName =
          row.name !== undefined ? row.name.trim() : product.name;
        if (nextName.length === 0 || nextName.length > 255) {
          throw new SetRowValidationError(
            "Set name must be between 1 and 255 characters.",
          );
        }

        const nextSku = row.sku !== undefined ? row.sku.trim() : variant.sku;
        if (nextSku.length === 0 || nextSku.length > 128) {
          throw new SetRowValidationError(
            "SKU must be between 1 and 128 characters.",
          );
        }

        const nextEan = row.ean === undefined ? variant.ean : row.ean;
        const nextStatus = row.status ?? toProductStatus(product.status);
        const now = new Date();

        await tx
          .update(products)
          .set({
            name: nextName,
            status: nextStatus,
            updatedAt: now,
          })
          .where(eq(products.id, product.id));

        await tx
          .update(productVariants)
          .set({
            name: row.name !== undefined ? nextName : variant.name,
            sku: nextSku,
            ean: nextEan,
            updatedAt: now,
          })
          .where(eq(productVariants.id, variant.id));

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "bundle.bulk_updated",
          resource: "products",
          resourceId: product.id,
          changes: {
            ...(row.name !== undefined
              ? { name: { from: product.name, to: nextName } }
              : {}),
            ...(row.sku !== undefined
              ? { sku: { from: variant.sku, to: nextSku } }
              : {}),
            ...(row.ean !== undefined
              ? { ean: { from: variant.ean, to: row.ean } }
              : {}),
            ...(row.status !== undefined
              ? { status: { from: product.status, to: nextStatus } }
              : {}),
          },
        });

        return {
          name: nextName,
          sku: nextSku,
          ean: nextEan,
          status: nextStatus,
          updatedAt: now.toISOString(),
          variantUpdatedAt: now.toISOString(),
        };
      });

      updatedCount += 1;
      results.push({
        productId: row.productId,
        variantId: row.variantId,
        status: "UPDATED",
        latestValues,
      });
    } catch (err) {
      const latestValues = await loadLatestValues(row.productId, row.variantId);
      if (err instanceof SetRowConflictError) {
        conflictCount += 1;
        results.push({
          productId: row.productId,
          variantId: row.variantId,
          status: "CONFLICT",
          error: err.message,
          latestValues,
        });
      } else if (err instanceof SetRowValidationError) {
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
          error: "A variant or set with that SKU already exists.",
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

  const response: BulkEditSetsResponse = {
    replayed: false,
    updatedCount,
    conflictCount,
    errorCount,
    results,
  };

  if (scopedKey) {
    try {
      await db.insert(productBulkEdits).values({
        accountId: auth.accountId,
        idempotencyKey: scopedKey,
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
              eq(productBulkEdits.idempotencyKey, scopedKey),
            ),
          )
          .limit(1);
        if (
          concurrent &&
          concurrent.requestHash === requestHash &&
          isBulkEditSetsResponse(concurrent.responsePayload)
        ) {
          return {
            ...concurrent.responsePayload,
            replayed: true,
          };
        }
      }
      throw err;
    }
  }

  return response;
}
