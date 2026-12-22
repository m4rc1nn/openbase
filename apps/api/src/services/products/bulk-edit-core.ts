import {
  and,
  auditLogs,
  eq,
  isNull,
  products,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  ProductStatus,
  ProductVariantKind,
  type BulkEditCoreProductLatestValues,
  type BulkEditCoreProductRowInput,
  type BulkEditCoreProductRowResult,
} from "@openbase/contracts";

class CoreRowConflictError extends Error {}
class CoreRowValidationError extends Error {}

function toProductStatus(raw: string): ProductStatus {
  return raw === ProductStatus.ARCHIVED
    ? ProductStatus.ARCHIVED
    : ProductStatus.ACTIVE;
}

async function loadLatestCoreValues(
  db: DbClient,
  accountId: string,
  productId: string,
): Promise<BulkEditCoreProductLatestValues | undefined> {
  const [product] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.accountId, accountId),
        eq(products.id, productId),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);

  if (!product) {
    return undefined;
  }

  const variants = await db
    .select({
      id: productVariants.id,
      name: productVariants.name,
      updatedAt: productVariants.updatedAt,
    })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        eq(productVariants.productId, productId),
        eq(productVariants.kind, ProductVariantKind.STANDARD),
        isNull(productVariants.deletedAt),
      ),
    );

  const singleVariant = variants.length === 1 ? variants[0] : undefined;

  return {
    name: product.name,
    category: product.category,
    description: product.description,
    status: toProductStatus(product.status),
    updatedAt: product.updatedAt.toISOString(),
    singleVariantName: singleVariant ? singleVariant.name : null,
    singleVariantUpdatedAt: singleVariant
      ? singleVariant.updatedAt.toISOString()
      : null,
  };
}

export async function processCoreProductBulkEditRow(
  db: DbClient,
  auth: AuthContext,
  row: BulkEditCoreProductRowInput,
): Promise<BulkEditCoreProductRowResult> {
  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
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

      if (!existing) {
        throw new CoreRowValidationError(
          `Product '${row.productId}' not found.`,
        );
      }

      if (existing.updatedAt.toISOString() !== row.expectedUpdatedAt) {
        throw new CoreRowConflictError(
          "Product was modified by another operation.",
        );
      }

      const nextName = row.name !== undefined ? row.name.trim() : existing.name;
      if (nextName.length === 0 || nextName.length > 255) {
        throw new CoreRowValidationError(
          "Product name must be between 1 and 255 characters.",
        );
      }

      let nextCategory = existing.category;
      if (row.category !== undefined) {
        if (row.category === null) {
          nextCategory = null;
        } else {
          const trimmed = row.category.trim();
          if (trimmed.length > 120) {
            throw new CoreRowValidationError(
              "Category must be 120 characters or fewer.",
            );
          }
          nextCategory = trimmed.length > 0 ? trimmed : null;
        }
      }

      let nextDescription = existing.description;
      if (row.description !== undefined) {
        if (row.description === null) {
          nextDescription = null;
        } else {
          const trimmed = row.description.trim();
          if (trimmed.length > 4000) {
            throw new CoreRowValidationError(
              "Description must be 4000 characters or fewer.",
            );
          }
          nextDescription = trimmed.length > 0 ? trimmed : null;
        }
      }

      const nextStatus = row.status ?? toProductStatus(existing.status);
      const now = new Date();

      await tx
        .update(products)
        .set({
          name: nextName,
          category: nextCategory,
          description: nextDescription,
          status: nextStatus,
          updatedAt: now,
        })
        .where(eq(products.id, existing.id));

      let syncedSingleVariantId: string | null = null;
      if (row.syncSingleVariantName && row.name !== undefined) {
        const activeVariants = await tx
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              eq(productVariants.productId, existing.id),
              eq(productVariants.kind, ProductVariantKind.STANDARD),
              isNull(productVariants.deletedAt),
            ),
          )
          .for("update");

        if (activeVariants.length === 1 && activeVariants[0]) {
          const single = activeVariants[0];
          if (
            row.expectedSingleVariantUpdatedAt &&
            single.updatedAt.toISOString() !==
              row.expectedSingleVariantUpdatedAt
          ) {
            throw new CoreRowConflictError(
              "Single variant was modified by another operation.",
            );
          }
          await tx
            .update(productVariants)
            .set({
              name: nextName,
              updatedAt: now,
            })
            .where(eq(productVariants.id, single.id));
          syncedSingleVariantId = single.id;
        }
      }

      await tx.insert(auditLogs).values({
        accountId: auth.accountId,
        actorId: auth.actorId,
        actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
        action: "product.bulk_updated",
        resource: "products",
        resourceId: existing.id,
        changes: {
          ...(row.name !== undefined
            ? { name: { from: existing.name, to: nextName } }
            : {}),
          ...(row.category !== undefined
            ? { category: { from: existing.category, to: nextCategory } }
            : {}),
          ...(row.description !== undefined
            ? {
                description: {
                  from: existing.description,
                  to: nextDescription,
                },
              }
            : {}),
          ...(row.status !== undefined
            ? { status: { from: existing.status, to: nextStatus } }
            : {}),
          ...(syncedSingleVariantId ? { syncedSingleVariantId } : {}),
        },
      });
    });

    const latestValues = await loadLatestCoreValues(
      db,
      auth.accountId,
      row.productId,
    );
    return {
      productId: row.productId,
      status: "UPDATED",
      latestValues,
    };
  } catch (err) {
    const latestValues = await loadLatestCoreValues(
      db,
      auth.accountId,
      row.productId,
    );
    if (err instanceof CoreRowConflictError) {
      return {
        productId: row.productId,
        status: "CONFLICT",
        error: err.message,
        latestValues,
      };
    }
    if (err instanceof CoreRowValidationError) {
      return {
        productId: row.productId,
        status: "VALIDATION_ERROR",
        error: err.message,
        latestValues,
      };
    }
    return {
      productId: row.productId,
      status: "VALIDATION_ERROR",
      error: err instanceof Error ? err.message : String(err),
      latestValues,
    };
  }
}
