import {
  and,
  applyStockAdjustmentInTx,
  asc,
  eq,
  inventoryLevels,
  inventoryReservations,
  isNull,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  InventoryMovementType,
  ProductVariantKind,
  toAuditActorType,
  type CreateProductVariantInput,
  type FeatureFlags,
  type ProductSummary,
  type ProductVariant,
  type UpdateProductVariantRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import {
  isPgUniqueViolation,
  mapInventoryDomainError,
} from "../../lib/inventory/errors";
import {
  assertVariantsNotUsedInActiveBundlesInTx,
  validateAndReplaceBundleComponentsInTx,
} from "../bundles/bundles.service";
import {
  normalizeVariantAttributesOrThrow,
  validateInitialStockExpiresAtOrThrow,
} from "./hydration";

type GetProductDetailFn = (
  auth: AuthContext,
  id: string,
) => Promise<{ readonly product: ProductSummary }>;

export async function createVariantOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  getProductDetail: GetProductDetailFn,
  auth: AuthContext,
  productId: string,
  input: CreateProductVariantInput,
): Promise<ProductVariant> {
  if (
    input.purchasePriceGross !== undefined &&
    !getFeatureFlags().purchaseCost
  ) {
    throw new ForbiddenError("Purchase cost feature is disabled.");
  }

  try {
    const variantId = await db.transaction(async (tx) => {
      const [productRow] = await tx
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            eq(products.accountId, auth.accountId),
            eq(products.id, productId),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);

      if (!productRow) {
        throw new NotFoundError(`Product '${productId}' not found.`);
      }

      const now = new Date();
      const normalizedAttributes = normalizeVariantAttributesOrThrow(
        input.attributes,
      );
      const initialExpiresAt = validateInitialStockExpiresAtOrThrow(
        input.initialStock,
        input.initialStockExpiresAt,
      );

      const variantKind = input.kind ?? ProductVariantKind.STANDARD;
      if (
        variantKind === ProductVariantKind.BUNDLE &&
        input.initialStock &&
        input.initialStock > 0
      ) {
        throw new UnprocessableEntityError(
          "A set cannot have manual initial stock. Stock is calculated from its components.",
        );
      }
      if (
        variantKind === ProductVariantKind.BUNDLE &&
        (!input.bundleComponents || input.bundleComponents.length === 0)
      ) {
        throw new UnprocessableEntityError(
          "A set must contain at least one component product.",
        );
      }

      const [createdVariant] = await tx
        .insert(productVariants)
        .values({
          accountId: auth.accountId,
          productId,
          kind: variantKind,
          sku: input.sku,
          ean: input.ean ?? null,
          name: input.name,
          imageUrl: input.imageUrl ?? null,
          priceGross: input.priceGross.toFixed(2),
          purchasePriceGross:
            input.purchasePriceGross !== undefined &&
            input.purchasePriceGross !== null
              ? input.purchasePriceGross.toFixed(2)
              : null,
          currency: input.currency ?? "PLN",
          vatRate:
            input.vatRate !== undefined && input.vatRate !== null
              ? input.vatRate.toFixed(2)
              : null,
          weightGrams: input.weightGrams ?? null,
          lengthMm: input.lengthMm ?? null,
          widthMm: input.widthMm ?? null,
          heightMm: input.heightMm ?? null,
          attributes: normalizedAttributes,
          updatedAt: now,
        })
        .returning({ id: productVariants.id });

      if (!createdVariant) {
        throw new Error("Failed to create variant.");
      }

      await tx.insert(variantInventoryRevisions).values({
        accountId: auth.accountId,
        variantId: createdVariant.id,
        revision: 0,
      });

      await tx.insert(inventoryLevels).values({
        accountId: auth.accountId,
        variantId: createdVariant.id,
        onHand: 0,
        reserved: 0,
        stockVersion: 0,
      });

      if (variantKind === ProductVariantKind.BUNDLE && input.bundleComponents) {
        await validateAndReplaceBundleComponentsInTx(tx, {
          accountId: auth.accountId,
          bundleVariantId: createdVariant.id,
          components: input.bundleComponents,
        });
      } else if (input.initialStock && input.initialStock > 0) {
        await applyStockAdjustmentInTx(tx, {
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: toAuditActorType(auth.actorType),
          movementTypeOverride: InventoryMovementType.OPENING_BALANCE,
          input: {
            mode: "DELTA",
            variantId: createdVariant.id,
            movementType: InventoryMovementType.RECEIPT,
            delta: input.initialStock,
            expiresAt: initialExpiresAt,
            reason: "Opening balance on variant creation",
          },
        });
      }

      return createdVariant.id;
    });

    const detail = await getProductDetail(auth, productId);
    const variant = detail.product.variants.find((v) => v.id === variantId);
    if (!variant) {
      throw new NotFoundError(`Variant '${variantId}' not found.`);
    }
    return variant;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        `Variant with SKU '${input.sku}' already exists.`,
      );
    }
    mapInventoryDomainError(err);
  }
}

export async function updateVariantOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  getProductDetail: GetProductDetailFn,
  auth: AuthContext,
  productId: string,
  variantId: string,
  input: UpdateProductVariantRequest,
): Promise<ProductVariant> {
  if (
    input.purchasePriceGross !== undefined &&
    !getFeatureFlags().purchaseCost
  ) {
    throw new ForbiddenError("Purchase cost feature is disabled.");
  }

  try {
    const [existing] = await db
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

    if (!existing) {
      throw new NotFoundError(`Variant '${variantId}' not found.`);
    }

    const nextAttributes =
      input.attributes !== undefined
        ? normalizeVariantAttributesOrThrow(input.attributes)
        : existing.attributes;

    await db
      .update(productVariants)
      .set({
        sku: input.sku ?? existing.sku,
        ean: input.ean === undefined ? existing.ean : input.ean,
        name: input.name ?? existing.name,
        imageUrl:
          input.imageUrl === undefined ? existing.imageUrl : input.imageUrl,
        priceGross:
          input.priceGross !== undefined
            ? input.priceGross.toFixed(2)
            : existing.priceGross,
        purchasePriceGross:
          input.purchasePriceGross === undefined
            ? existing.purchasePriceGross
            : input.purchasePriceGross === null
              ? null
              : input.purchasePriceGross.toFixed(2),
        currency: input.currency ?? existing.currency,
        vatRate:
          input.vatRate === undefined
            ? existing.vatRate
            : input.vatRate === null
              ? null
              : input.vatRate.toFixed(2),
        weightGrams:
          input.weightGrams === undefined
            ? existing.weightGrams
            : input.weightGrams,
        lengthMm:
          input.lengthMm === undefined ? existing.lengthMm : input.lengthMm,
        widthMm: input.widthMm === undefined ? existing.widthMm : input.widthMm,
        heightMm:
          input.heightMm === undefined ? existing.heightMm : input.heightMm,
        attributes: nextAttributes,
        updatedAt: new Date(),
      })
      .where(eq(productVariants.id, variantId));

    const detail = await getProductDetail(auth, productId);
    const variant = detail.product.variants.find((v) => v.id === variantId);
    if (!variant) {
      throw new NotFoundError(`Variant '${variantId}' not found.`);
    }
    return variant;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError("A variant with that SKU already exists.");
    }
    throw err;
  }
}

export async function deleteVariantOperation(
  db: DbClient,
  auth: AuthContext,
  productId: string,
  variantId: string,
  options?: { readonly unlinkListings?: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    const activeVariants = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          eq(productVariants.productId, productId),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.id))
      .for("update");

    const existing = activeVariants.find((v) => v.id === variantId);

    if (!existing) {
      throw new NotFoundError(`Variant '${variantId}' not found.`);
    }

    const [activeRes] = await tx
      .select({ id: inventoryReservations.id })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.accountId, auth.accountId),
          eq(inventoryReservations.variantId, variantId),
          eq(inventoryReservations.status, "ACTIVE"),
        ),
      )
      .limit(1);

    if (activeRes) {
      throw new ConflictError(
        "Cannot delete variant with active order reservations.",
      );
    }

    await assertVariantsNotUsedInActiveBundlesInTx(tx, auth.accountId, [
      variantId,
    ]);

    const [linkedListing] = await tx
      .select({ id: productListings.id })
      .from(productListings)
      .where(
        and(
          eq(productListings.accountId, auth.accountId),
          eq(productListings.variantId, variantId),
        ),
      )
      .limit(1);

    if (linkedListing) {
      if (!options?.unlinkListings) {
        throw new ConflictError(
          "Cannot delete variant with linked marketplace listings. Confirm unlinking before deleting.",
        );
      }
      await tx
        .delete(productListings)
        .where(
          and(
            eq(productListings.accountId, auth.accountId),
            eq(productListings.variantId, variantId),
          ),
        );
    }

    const now = new Date();
    await tx
      .update(productVariants)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(productVariants.id, variantId));
  });
}
