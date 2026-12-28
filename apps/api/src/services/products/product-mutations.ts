import {
  and,
  applyStockAdjustmentInTx,
  asc,
  eq,
  ilike,
  inArray,
  inventoryLevels,
  inventoryReservations,
  isNull,
  productBundleComponents,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  InventoryMovementType,
  ProductStatus,
  ProductVariantKind,
  toAuditActorType,
  type CreateProductRequest,
  type FeatureFlags,
  type ProductSummary,
  type UpdateProductRequest,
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
import { escapeLikePattern } from "../../lib/sql";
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

export async function createProductOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  getProductDetail: GetProductDetailFn,
  auth: AuthContext,
  input: CreateProductRequest,
): Promise<ProductSummary> {
  if (
    input.variants.some((v) => v.purchasePriceGross !== undefined) &&
    !getFeatureFlags().purchaseCost
  ) {
    throw new ForbiddenError("Purchase cost feature is disabled.");
  }

  try {
    const productId = await db.transaction(async (tx) => {
      const now = new Date();

      const [createdProduct] = await tx
        .insert(products)
        .values({
          accountId: auth.accountId,
          name: input.name,
          description: input.description ?? null,
          category: input.category ?? null,
          imageUrl: input.imageUrl ?? null,
          status: input.status ?? ProductStatus.ACTIVE,
          metadata: input.metadata ?? {},
          updatedAt: now,
        })
        .returning({ id: products.id });

      if (!createdProduct) {
        throw new Error("Failed to create product.");
      }

      for (const variantInput of input.variants) {
        const normalizedAttributes = normalizeVariantAttributesOrThrow(
          variantInput.attributes,
        );
        const initialExpiresAt = validateInitialStockExpiresAtOrThrow(
          variantInput.initialStock,
          variantInput.initialStockExpiresAt,
        );
        const variantKind = variantInput.kind ?? ProductVariantKind.STANDARD;
        if (
          variantKind === ProductVariantKind.BUNDLE &&
          variantInput.initialStock &&
          variantInput.initialStock > 0
        ) {
          throw new UnprocessableEntityError(
            "A set cannot have manual initial stock. Stock is calculated from its components.",
          );
        }
        if (
          variantKind === ProductVariantKind.BUNDLE &&
          (!variantInput.bundleComponents ||
            variantInput.bundleComponents.length === 0)
        ) {
          throw new UnprocessableEntityError(
            "A set must contain at least one component product.",
          );
        }
        const [createdVariant] = await tx
          .insert(productVariants)
          .values({
            accountId: auth.accountId,
            productId: createdProduct.id,
            kind: variantKind,
            sku: variantInput.sku,
            ean: variantInput.ean ?? null,
            name: variantInput.name,
            imageUrl: variantInput.imageUrl ?? null,
            priceGross: variantInput.priceGross.toFixed(2),
            purchasePriceGross:
              variantInput.purchasePriceGross !== undefined &&
              variantInput.purchasePriceGross !== null
                ? variantInput.purchasePriceGross.toFixed(2)
                : null,
            currency: variantInput.currency ?? "PLN",
            vatRate:
              variantInput.vatRate !== undefined &&
              variantInput.vatRate !== null
                ? variantInput.vatRate.toFixed(2)
                : null,
            weightGrams: variantInput.weightGrams ?? null,
            lengthMm: variantInput.lengthMm ?? null,
            widthMm: variantInput.widthMm ?? null,
            heightMm: variantInput.heightMm ?? null,
            attributes: normalizedAttributes,
            updatedAt: now,
          })
          .returning({ id: productVariants.id });

        if (!createdVariant) {
          throw new Error("Failed to create product variant.");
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

        if (
          variantKind === ProductVariantKind.BUNDLE &&
          variantInput.bundleComponents
        ) {
          await validateAndReplaceBundleComponentsInTx(tx, {
            accountId: auth.accountId,
            bundleVariantId: createdVariant.id,
            components: variantInput.bundleComponents,
          });
        } else if (variantInput.initialStock && variantInput.initialStock > 0) {
          await applyStockAdjustmentInTx(tx, {
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: toAuditActorType(auth.actorType),
            movementTypeOverride: InventoryMovementType.OPENING_BALANCE,
            input: {
              mode: "DELTA",
              variantId: createdVariant.id,
              movementType: InventoryMovementType.RECEIPT,
              delta: variantInput.initialStock,
              expiresAt: initialExpiresAt,
              reason: "Opening balance on product creation",
            },
          });
        }
      }

      return createdProduct.id;
    });

    const detail = await getProductDetail(auth, productId);
    return detail.product;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "A product variant with one of the provided SKUs already exists.",
      );
    }
    mapInventoryDomainError(err);
  }
}

export async function updateProductOperation(
  db: DbClient,
  getProductDetail: GetProductDetailFn,
  auth: AuthContext,
  id: string,
  input: UpdateProductRequest,
): Promise<ProductSummary> {
  const [existing] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.accountId, auth.accountId),
        eq(products.id, id),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new NotFoundError(`Product '${id}' not found.`);
  }

  await db
    .update(products)
    .set({
      name: input.name ?? existing.name,
      description:
        input.description === undefined
          ? existing.description
          : input.description,
      category:
        input.category === undefined ? existing.category : input.category,
      imageUrl:
        input.imageUrl === undefined ? existing.imageUrl : input.imageUrl,
      status: input.status ?? existing.status,
      metadata: input.metadata ?? existing.metadata,
      updatedAt: new Date(),
    })
    .where(eq(products.id, id));

  const detail = await getProductDetail(auth, id);
  return detail.product;
}

export async function duplicateProductOperation(
  db: DbClient,
  getProductDetail: GetProductDetailFn,
  auth: AuthContext,
  id: string,
): Promise<ProductSummary> {
  const MAX_COPY_ATTEMPTS = 5;

  for (let attempt = 0; attempt < MAX_COPY_ATTEMPTS; attempt += 1) {
    try {
      const newProductId = await db.transaction(async (tx) => {
        const [sourceProduct] = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.accountId, auth.accountId),
              eq(products.id, id),
              isNull(products.deletedAt),
            ),
          )
          .limit(1);

        if (!sourceProduct) {
          throw new NotFoundError(`Product '${id}' not found.`);
        }

        const sourceVariants = await tx
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              eq(productVariants.productId, id),
              isNull(productVariants.deletedAt),
            ),
          )
          .orderBy(asc(productVariants.createdAt), asc(productVariants.id));

        if (sourceVariants.length === 0) {
          throw new UnprocessableEntityError(
            "Cannot duplicate a product with no active variants.",
          );
        }

        const now = new Date();

        const [createdProduct] = await tx
          .insert(products)
          .values({
            accountId: auth.accountId,
            name: `${sourceProduct.name} (Copy)`,
            description: sourceProduct.description,
            category: sourceProduct.category,
            status: ProductStatus.ACTIVE,
            metadata: {
              duplicatedFromProductId: sourceProduct.id,
            },
            updatedAt: now,
          })
          .returning({ id: products.id });

        if (!createdProduct) {
          throw new Error("Failed to duplicate product.");
        }

        for (const srcVariant of sourceVariants) {
          const copyBase = `${srcVariant.sku}-COPY`;
          const existingCopySkus = await tx
            .select({ sku: productVariants.sku })
            .from(productVariants)
            .where(
              and(
                eq(productVariants.accountId, auth.accountId),
                ilike(productVariants.sku, `${escapeLikePattern(copyBase)}%`),
              ),
            );

          const taken = new Set(existingCopySkus.map((row) => row.sku));
          let suffixIndex = attempt === 0 ? 1 : attempt + 1;
          let candidateSku =
            suffixIndex === 1 ? copyBase : `${copyBase}-${suffixIndex}`;
          while (taken.has(candidateSku)) {
            suffixIndex += 1;
            candidateSku = `${copyBase}-${suffixIndex}`;
          }

          const [createdVariant] = await tx
            .insert(productVariants)
            .values({
              accountId: auth.accountId,
              productId: createdProduct.id,
              kind: srcVariant.kind,
              sku: candidateSku,
              ean: null,
              name: srcVariant.name,
              priceGross: srcVariant.priceGross,
              purchasePriceGross: srcVariant.purchasePriceGross,
              currency: srcVariant.currency,
              vatRate: srcVariant.vatRate,
              weightGrams: srcVariant.weightGrams,
              lengthMm: srcVariant.lengthMm,
              widthMm: srcVariant.widthMm,
              heightMm: srcVariant.heightMm,
              attributes: srcVariant.attributes,
              updatedAt: now,
            })
            .returning({ id: productVariants.id });

          if (!createdVariant) {
            throw new Error("Failed to duplicate product variant.");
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

          if (srcVariant.kind === ProductVariantKind.BUNDLE) {
            const srcComponents = await tx
              .select({
                componentVariantId: productBundleComponents.componentVariantId,
                quantity: productBundleComponents.quantity,
              })
              .from(productBundleComponents)
              .where(
                and(
                  eq(productBundleComponents.accountId, auth.accountId),
                  eq(productBundleComponents.bundleVariantId, srcVariant.id),
                ),
              )
              .orderBy(
                asc(productBundleComponents.sortOrder),
                asc(productBundleComponents.id),
              );

            if (srcComponents.length > 0) {
              await validateAndReplaceBundleComponentsInTx(tx, {
                accountId: auth.accountId,
                bundleVariantId: createdVariant.id,
                components: srcComponents,
              });
            }
          }
        }

        return createdProduct.id;
      });

      const detail = await getProductDetail(auth, newProductId);
      return detail.product;
    } catch (err) {
      if (isPgUniqueViolation(err) && attempt < MAX_COPY_ATTEMPTS - 1) {
        continue;
      }
      if (isPgUniqueViolation(err)) {
        throw new ConflictError(
          "Unable to allocate a unique SKU for duplicated product after retries.",
        );
      }
      throw err;
    }
  }

  throw new ConflictError(
    "Unable to allocate a unique SKU for duplicated product.",
  );
}

export async function deleteProductOperation(
  db: DbClient,
  auth: AuthContext,
  id: string,
  options?: { readonly unlinkListings?: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(products)
      .where(
        and(
          eq(products.accountId, auth.accountId),
          eq(products.id, id),
          isNull(products.deletedAt),
        ),
      )
      .for("update");

    if (!existing) {
      throw new NotFoundError(`Product '${id}' not found.`);
    }

    const variantRows = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, auth.accountId),
          eq(productVariants.productId, id),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.id))
      .for("update");

    const variantIds = variantRows.map((v) => v.id);
    if (variantIds.length > 0) {
      const [activeRes] = await tx
        .select({ id: inventoryReservations.id })
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.accountId, auth.accountId),
            inArray(inventoryReservations.variantId, variantIds),
            eq(inventoryReservations.status, "ACTIVE"),
          ),
        )
        .limit(1);

      if (activeRes) {
        throw new ConflictError(
          "Cannot delete product with active order reservations. Archive it instead.",
        );
      }

      await assertVariantsNotUsedInActiveBundlesInTx(
        tx,
        auth.accountId,
        variantIds,
        variantIds,
      );

      const [linkedListing] = await tx
        .select({ id: productListings.id })
        .from(productListings)
        .where(
          and(
            eq(productListings.accountId, auth.accountId),
            inArray(productListings.variantId, variantIds),
          ),
        )
        .limit(1);

      if (linkedListing) {
        if (!options?.unlinkListings) {
          throw new ConflictError(
            "Cannot delete product with linked marketplace listings. Unlink listings or confirm unlinking before deleting.",
          );
        }
        await tx
          .delete(productListings)
          .where(
            and(
              eq(productListings.accountId, auth.accountId),
              inArray(productListings.variantId, variantIds),
            ),
          );
      }
    }

    const now = new Date();
    if (variantIds.length > 0) {
      await tx
        .update(productVariants)
        .set({ deletedAt: now, updatedAt: now })
        .where(inArray(productVariants.id, variantIds));
    }

    await tx
      .update(products)
      .set({
        status: ProductStatus.ARCHIVED,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(products.id, id));
  });
}
