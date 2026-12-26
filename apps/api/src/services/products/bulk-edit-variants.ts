import {
  and,
  applyStockAdjustmentInTx,
  auditLogs,
  eq,
  InventoryDomainError,
  inventoryLevels,
  isNull,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  toAuditActorType,
  type BulkEditProductLatestValues,
  type BulkEditProductRowInput,
  type BulkEditProductRowResult,
} from "@openbase/contracts";
import { isPgUniqueViolation } from "../../lib/inventory/errors";

class VariantRowConflictError extends Error {
  constructor(
    readonly conflictFields: ("CATALOG" | "STOCK")[],
    message: string,
  ) {
    super(message);
  }
}

class VariantRowValidationError extends Error {}

async function loadLatestVariantValues(
  db: DbClient,
  accountId: string,
  productId: string,
  variantId: string,
  includeStock: boolean,
): Promise<BulkEditProductLatestValues | undefined> {
  const [variant] = await db
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        eq(productVariants.productId, productId),
        eq(productVariants.id, variantId),
        isNull(productVariants.deletedAt),
      ),
    )
    .limit(1);
  if (!variant) return undefined;

  let stockOnHand: number | null = null;
  let stockVersion: number | null = null;
  let safetyStock: number | null = null;
  let minStockAlert: number | null = null;
  if (includeStock) {
    const [lvl] = await db
      .select({
        onHand: inventoryLevels.onHand,
        stockVersion: inventoryLevels.stockVersion,
        safetyStock: inventoryLevels.safetyStock,
        minStockAlert: inventoryLevels.minStockAlert,
      })
      .from(inventoryLevels)
      .where(
        and(
          eq(inventoryLevels.accountId, accountId),
          eq(inventoryLevels.variantId, variantId),
        ),
      )
      .limit(1);
    stockOnHand = lvl?.onHand ?? 0;
    stockVersion = lvl?.stockVersion ?? 0;
    safetyStock = lvl?.safetyStock ?? 0;
    minStockAlert = lvl?.minStockAlert ?? null;
  }

  return {
    variantName: variant.name,
    sku: variant.sku,
    ean: variant.ean,
    vatRate: variant.vatRate,
    purchasePriceGross: variant.purchasePriceGross,
    priceGross: variant.priceGross,
    currency: variant.currency,
    updatedAt: variant.updatedAt.toISOString(),
    stockOnHand,
    stockVersion,
    ...(includeStock ? { safetyStock, minStockAlert } : {}),
  };
}

export async function processVariantBulkEditRow(
  db: DbClient,
  auth: AuthContext,
  row: BulkEditProductRowInput,
  options: {
    readonly reason?: string;
    readonly hasStockEditInBatch: boolean;
  },
): Promise<BulkEditProductRowResult> {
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
        throw new VariantRowValidationError(
          `Variant '${row.variantId}' not found.`,
        );
      }

      const rowHasCatalog =
        row.variantName !== undefined ||
        row.sku !== undefined ||
        row.ean !== undefined ||
        row.vatRate !== undefined ||
        row.purchasePriceGross !== undefined ||
        row.priceGross !== undefined ||
        row.currency !== undefined;

      if (rowHasCatalog) {
        if (existing.updatedAt.toISOString() !== row.expectedUpdatedAt) {
          throw new VariantRowConflictError(
            ["CATALOG"],
            "Product variant was modified by another operation.",
          );
        }

        const nextVariantName =
          row.variantName !== undefined
            ? row.variantName.trim()
            : existing.name;
        if (nextVariantName.length === 0 || nextVariantName.length > 255) {
          throw new VariantRowValidationError(
            "Variant name must be between 1 and 255 characters.",
          );
        }

        const nextSku = row.sku !== undefined ? row.sku.trim() : existing.sku;
        if (nextSku.length === 0 || nextSku.length > 128) {
          throw new VariantRowValidationError(
            "SKU must be between 1 and 128 characters.",
          );
        }

        const nextVatRate =
          row.vatRate === undefined
            ? existing.vatRate
            : row.vatRate === null
              ? null
              : row.vatRate.toFixed(2);

        const nextPurchasePriceGross =
          row.purchasePriceGross === undefined
            ? existing.purchasePriceGross
            : row.purchasePriceGross === null
              ? null
              : row.purchasePriceGross.toFixed(2);

        await tx
          .update(productVariants)
          .set({
            name: nextVariantName,
            sku: nextSku,
            ean: row.ean === undefined ? existing.ean : row.ean,
            vatRate: nextVatRate,
            purchasePriceGross: nextPurchasePriceGross,
            priceGross:
              row.priceGross !== undefined
                ? row.priceGross.toFixed(2)
                : existing.priceGross,
            currency: row.currency ?? existing.currency,
            updatedAt: new Date(),
          })
          .where(eq(productVariants.id, existing.id));

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "product_variant.bulk_updated",
          resource: "product_variants",
          resourceId: existing.id,
          changes: {
            ...(row.variantName !== undefined
              ? { name: { from: existing.name, to: nextVariantName } }
              : {}),
            ...(row.sku !== undefined
              ? { sku: { from: existing.sku, to: nextSku } }
              : {}),
            ...(row.ean !== undefined
              ? { ean: { from: existing.ean, to: row.ean } }
              : {}),
            ...(row.vatRate !== undefined
              ? { vatRate: { from: existing.vatRate, to: nextVatRate } }
              : {}),
            ...(row.purchasePriceGross !== undefined
              ? {
                  purchasePriceGross: {
                    from: existing.purchasePriceGross,
                    to: nextPurchasePriceGross,
                  },
                }
              : {}),
            ...(row.priceGross !== undefined
              ? {
                  priceGross: {
                    from: existing.priceGross,
                    to: row.priceGross.toFixed(2),
                  },
                }
              : {}),
            ...(row.currency !== undefined
              ? { currency: { from: existing.currency, to: row.currency } }
              : {}),
          },
        });
      }

      if (
        row.stockQuantity !== undefined ||
        row.safetyStock !== undefined ||
        row.minStockAlert !== undefined
      ) {
        if (existing.kind === "BUNDLE") {
          throw new VariantRowValidationError(
            "Stock for a set is calculated automatically from its components.",
          );
        }
        let targetQuantity = row.stockQuantity;
        if (targetQuantity === undefined) {
          const [currentLevel] = await tx
            .select({ onHand: inventoryLevels.onHand })
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.accountId, auth.accountId),
                eq(inventoryLevels.variantId, row.variantId),
              ),
            )
            .limit(1);
          targetQuantity = currentLevel?.onHand ?? 0;
        }
        try {
          await applyStockAdjustmentInTx(tx, {
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: toAuditActorType(auth.actorType),
            input: {
              mode: "SET",
              variantId: row.variantId,
              quantity: targetQuantity,
              ...(row.safetyStock !== undefined
                ? { safetyStock: row.safetyStock }
                : {}),
              ...(row.minStockAlert !== undefined
                ? { minStockAlert: row.minStockAlert }
                : {}),
              expectedStockVersion: row.expectedStockVersion ?? 0,
              reason: options.reason ?? "Spreadsheet bulk edit",
            },
          });
        } catch (err) {
          if (
            err instanceof InventoryDomainError &&
            err.code === "STOCK_VERSION_CONFLICT"
          ) {
            throw new VariantRowConflictError(["STOCK"], err.message);
          }
          if (err instanceof InventoryDomainError) {
            throw new VariantRowValidationError(err.message);
          }
          throw err;
        }
      }
    });

    const latestValues = await loadLatestVariantValues(
      db,
      auth.accountId,
      row.productId,
      row.variantId,
      options.hasStockEditInBatch,
    );
    return {
      productId: row.productId,
      variantId: row.variantId,
      status: "UPDATED",
      latestValues,
    };
  } catch (err) {
    const latestValues = await loadLatestVariantValues(
      db,
      auth.accountId,
      row.productId,
      row.variantId,
      options.hasStockEditInBatch,
    );
    if (err instanceof VariantRowConflictError) {
      return {
        productId: row.productId,
        variantId: row.variantId,
        status: "CONFLICT",
        conflictFields: err.conflictFields,
        error: err.message,
        latestValues,
      };
    }
    if (err instanceof VariantRowValidationError) {
      return {
        productId: row.productId,
        variantId: row.variantId,
        status: "VALIDATION_ERROR",
        error: err.message,
        latestValues,
      };
    }
    if (isPgUniqueViolation(err)) {
      return {
        productId: row.productId,
        variantId: row.variantId,
        status: "VALIDATION_ERROR",
        error: "A variant with that SKU already exists.",
        latestValues,
      };
    }
    return {
      productId: row.productId,
      variantId: row.variantId,
      status: "VALIDATION_ERROR",
      error: err instanceof Error ? err.message : String(err),
      latestValues,
    };
  }
}
