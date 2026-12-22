import { notInArray } from "drizzle-orm";
import {
  and,
  asc,
  auditLogs,
  eq,
  inArray,
  incrementVariantRevisionAndEnqueueSyncInTx,
  inventoryLevels,
  isNull,
  marketplaceOffers,
  productBundleComponents,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  ProductStatus,
  ProductVariantKind,
  type BulkEditSetsPreviewRequest,
  type BulkEditSetsPreviewResponse,
  type BulkEditSetsRequest,
  type BulkEditSetsResponse,
  type BundleComponentInput,
  type CreateSetFromOfferRequest,
  type ProductListing,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import {
  bulkEditSetsOperation,
  previewBulkEditSetsOperation,
} from "./bulk-edit";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../../lib/inventory/errors";
import {
  hydrateProductSummaries,
  toProductListingDto,
} from "../products/hydration";

export interface BundlesService {
  setBundleComponents(
    auth: AuthContext,
    bundleVariantId: string,
    components: readonly BundleComponentInput[],
  ): Promise<ProductVariant>;
  createSetFromOffer(
    auth: AuthContext,
    input: CreateSetFromOfferRequest,
  ): Promise<{ product: ProductSummary; listing: ProductListing }>;
  previewBulkEditSets(
    auth: AuthContext,
    input: BulkEditSetsPreviewRequest,
  ): Promise<BulkEditSetsPreviewResponse>;
  bulkEditSets(
    auth: AuthContext,
    input: BulkEditSetsRequest,
    idempotencyKey?: string,
  ): Promise<BulkEditSetsResponse>;
}

export async function validateAndReplaceBundleComponentsInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    bundleVariantId: string;
    components: readonly BundleComponentInput[];
  },
): Promise<void> {
  const { accountId, bundleVariantId, components } = params;

  if (components.length === 0) {
    throw new UnprocessableEntityError(
      "A set must contain at least one component product.",
    );
  }

  const seenIds = new Set<string>();
  for (const comp of components) {
    if (comp.componentVariantId === bundleVariantId) {
      throw new UnprocessableEntityError(
        "A set cannot contain itself as a component.",
      );
    }
    if (seenIds.has(comp.componentVariantId)) {
      throw new UnprocessableEntityError(
        "Each component product can only appear once in a set. Increase its quantity instead.",
      );
    }
    if (comp.quantity < 1) {
      throw new UnprocessableEntityError(
        "Component quantity must be at least 1.",
      );
    }
    seenIds.add(comp.componentVariantId);
  }

  const componentIds = [...seenIds].sort();
  const componentRows = await tx
    .select({
      id: productVariants.id,
      kind: productVariants.kind,
      sku: productVariants.sku,
    })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        inArray(productVariants.id, componentIds),
        isNull(productVariants.deletedAt),
      ),
    )
    .orderBy(asc(productVariants.id))
    .for("update");

  if (componentRows.length !== componentIds.length) {
    throw new UnprocessableEntityError(
      "One or more selected component variants were not found.",
    );
  }

  for (const row of componentRows) {
    if (row.kind === ProductVariantKind.BUNDLE) {
      throw new UnprocessableEntityError(
        `Component '${row.sku}' is already a set. Nested sets are not supported.`,
      );
    }
  }

  await tx
    .delete(productBundleComponents)
    .where(
      and(
        eq(productBundleComponents.accountId, accountId),
        eq(productBundleComponents.bundleVariantId, bundleVariantId),
      ),
    );

  const now = new Date();
  await tx.insert(productBundleComponents).values(
    components.map((comp, index) => ({
      accountId,
      bundleVariantId,
      componentVariantId: comp.componentVariantId,
      quantity: comp.quantity,
      sortOrder: index,
      updatedAt: now,
    })),
  );
}

export async function assertVariantsNotUsedInActiveBundlesInTx(
  tx: DbExecutor,
  accountId: string,
  variantIds: readonly string[],
  excludedBundleVariantIds?: readonly string[],
): Promise<void> {
  if (variantIds.length === 0) {
    return;
  }

  const conditions = [
    eq(productBundleComponents.accountId, accountId),
    inArray(productBundleComponents.componentVariantId, [...variantIds]),
  ];
  if (excludedBundleVariantIds && excludedBundleVariantIds.length > 0) {
    conditions.push(
      notInArray(productBundleComponents.bundleVariantId, [
        ...excludedBundleVariantIds,
      ]),
    );
  }

  const refs = await tx
    .select({
      bundleProductName: products.name,
      bundleSku: productVariants.sku,
    })
    .from(productBundleComponents)
    .innerJoin(
      productVariants,
      and(
        eq(productVariants.accountId, productBundleComponents.accountId),
        eq(productVariants.id, productBundleComponents.bundleVariantId),
        isNull(productVariants.deletedAt),
      ),
    )
    .innerJoin(
      products,
      and(
        eq(products.accountId, productVariants.accountId),
        eq(products.id, productVariants.productId),
        isNull(products.deletedAt),
      ),
    )
    .where(and(...conditions))
    .limit(5);

  if (refs.length > 0) {
    const names = [
      ...new Set(refs.map((r) => `${r.bundleProductName} (${r.bundleSku})`)),
    ].join(", ");
    throw new ConflictError(
      `Cannot delete product because it is used in active sets: ${names}. Remove it from those sets first.`,
    );
  }
}

export function createDrizzleBundlesService(db: DbClient): BundlesService {
  return {
    async setBundleComponents(
      auth: AuthContext,
      bundleVariantId: string,
      components: readonly BundleComponentInput[],
    ): Promise<ProductVariant> {
      const productId = await db.transaction(async (tx) => {
        // Lock the bundle variant and all referenced component variants together
        // in deterministic ascending ID order to avoid AB-BA deadlocks with
        // deleteVariant/deleteProduct.
        const variantIdsToLock = [
          ...new Set([
            bundleVariantId,
            ...components.map((c) => c.componentVariantId),
          ]),
        ].sort();
        const lockedVariants = await tx
          .select({
            id: productVariants.id,
            productId: productVariants.productId,
            kind: productVariants.kind,
            sku: productVariants.sku,
          })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              inArray(productVariants.id, variantIdsToLock),
              isNull(productVariants.deletedAt),
            ),
          )
          .orderBy(asc(productVariants.id))
          .for("update");

        const variant = lockedVariants.find((v) => v.id === bundleVariantId);

        if (!variant) {
          throw new NotFoundError(`Variant '${bundleVariantId}' not found.`);
        }

        if (variant.kind !== ProductVariantKind.BUNDLE) {
          throw new UnprocessableEntityError(
            `Variant '${variant.sku}' is not a set.`,
          );
        }

        await validateAndReplaceBundleComponentsInTx(tx, {
          accountId: auth.accountId,
          bundleVariantId: variant.id,
          components,
        });

        const now = new Date();
        await tx
          .update(productVariants)
          .set({ updatedAt: now })
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              eq(productVariants.id, variant.id),
            ),
          );
        await tx
          .update(products)
          .set({ updatedAt: now })
          .where(
            and(
              eq(products.accountId, auth.accountId),
              eq(products.id, variant.productId),
            ),
          );

        await incrementVariantRevisionAndEnqueueSyncInTx(
          tx,
          auth.accountId,
          variant.id,
          { propagateToBundles: false },
        );

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "BUNDLE_COMPONENTS_UPDATED",
          resource: "product_variant",
          resourceId: variant.id,
          changes: {
            componentCount: components.length,
            components: components.map((c) => ({
              componentVariantId: c.componentVariantId,
              quantity: c.quantity,
            })),
          },
        });

        return variant.productId;
      });

      const [productRow] = await db
        .select()
        .from(products)
        .where(
          and(
            eq(products.accountId, auth.accountId),
            eq(products.id, productId),
          ),
        )
        .limit(1);

      if (!productRow) {
        throw new NotFoundError(`Product '${productId}' not found.`);
      }

      const [hydrated] = await hydrateProductSummaries(db, auth.accountId, [
        productRow,
      ]);
      const updatedVariant = hydrated?.variants.find(
        (v) => v.id === bundleVariantId,
      );
      if (!updatedVariant) {
        throw new NotFoundError(`Variant '${bundleVariantId}' not found.`);
      }
      return updatedVariant;
    },

    async createSetFromOffer(
      auth: AuthContext,
      input: CreateSetFromOfferRequest,
    ): Promise<{ product: ProductSummary; listing: ProductListing }> {
      try {
        const result = await db.transaction(async (tx) => {
          const [offer] = await tx
            .select()
            .from(marketplaceOffers)
            .where(
              and(
                eq(marketplaceOffers.accountId, auth.accountId),
                eq(marketplaceOffers.id, input.offerId),
              ),
            )
            .limit(1);

          if (!offer) {
            throw new NotFoundError(
              `Marketplace offer '${input.offerId}' not found.`,
            );
          }

          if (offer.publicationStatus === "ARCHIVED") {
            throw new UnprocessableEntityError(
              "Archived marketplace offers cannot be used to create a set.",
            );
          }

          const [existingListing] = await tx
            .select({ id: productListings.id })
            .from(productListings)
            .where(
              and(
                eq(productListings.accountId, auth.accountId),
                eq(productListings.integrationId, offer.integrationId),
                eq(productListings.externalOfferId, offer.externalOfferId),
              ),
            )
            .limit(1);

          if (existingListing) {
            throw new ConflictError(
              "This marketplace offer is already linked to a product or set.",
            );
          }

          const now = new Date();
          const priceGross =
            input.priceGross !== undefined
              ? input.priceGross.toFixed(2)
              : offer.priceGross;
          const currency = (input.currency ?? offer.currency).toUpperCase();
          const imageUrl =
            input.imageUrl !== undefined ? input.imageUrl : offer.imageUrl;

          const [createdProduct] = await tx
            .insert(products)
            .values({
              accountId: auth.accountId,
              name: input.name,
              imageUrl,
              status: ProductStatus.ACTIVE,
              metadata: {},
              updatedAt: now,
            })
            .returning();

          if (!createdProduct) {
            throw new Error("Failed to create set product.");
          }

          const [createdVariant] = await tx
            .insert(productVariants)
            .values({
              accountId: auth.accountId,
              productId: createdProduct.id,
              kind: ProductVariantKind.BUNDLE,
              sku: input.sku,
              ean: input.ean ?? offer.ean ?? null,
              name: input.name,
              imageUrl,
              priceGross,
              currency,
              updatedAt: now,
            })
            .returning({ id: productVariants.id });

          if (!createdVariant) {
            throw new Error("Failed to create set variant.");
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
            safetyStock: 0,
            stockVersion: 0,
          });

          await validateAndReplaceBundleComponentsInTx(tx, {
            accountId: auth.accountId,
            bundleVariantId: createdVariant.id,
            components: input.components,
          });

          const [createdListing] = await tx
            .insert(productListings)
            .values({
              accountId: auth.accountId,
              variantId: createdVariant.id,
              integrationId: offer.integrationId,
              externalOfferId: offer.externalOfferId,
              externalSku: offer.externalSku,
              syncStockEnabled: input.syncStockEnabled ?? true,
              requestedVersion: 0,
              lastSyncedVersion: -1,
              updatedAt: now,
            })
            .returning();

          if (!createdListing) {
            throw new Error("Failed to create product listing for set.");
          }

          let listingRow = createdListing;
          if (input.syncStockEnabled ?? true) {
            await incrementVariantRevisionAndEnqueueSyncInTx(
              tx,
              auth.accountId,
              createdVariant.id,
              { propagateToBundles: false },
            );
            const [refreshedListing] = await tx
              .select()
              .from(productListings)
              .where(eq(productListings.id, createdListing.id))
              .limit(1);
            if (refreshedListing) {
              listingRow = refreshedListing;
            }
          }

          await tx.insert(auditLogs).values({
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
            action: "BUNDLE_CREATED_FROM_OFFER",
            resource: "product_variant",
            resourceId: createdVariant.id,
            changes: {
              offerId: offer.id,
              externalOfferId: offer.externalOfferId,
              componentCount: input.components.length,
            },
          });

          return {
            productRow: createdProduct,
            listingRow,
          };
        });

        const [hydratedProduct] = await hydrateProductSummaries(
          db,
          auth.accountId,
          [result.productRow],
        );
        if (!hydratedProduct) {
          throw new Error("Failed to hydrate created set product.");
        }

        return {
          product: hydratedProduct,
          listing: toProductListingDto(result.listingRow),
        };
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ConflictError(
            `A product or set with SKU '${input.sku}' already exists, or the offer is already linked.`,
          );
        }
        throw err;
      }
    },

    async previewBulkEditSets(
      auth: AuthContext,
      input: BulkEditSetsPreviewRequest,
    ): Promise<BulkEditSetsPreviewResponse> {
      return previewBulkEditSetsOperation(db, auth, input);
    },

    async bulkEditSets(
      auth: AuthContext,
      input: BulkEditSetsRequest,
      idempotencyKey?: string,
    ): Promise<BulkEditSetsResponse> {
      return bulkEditSetsOperation(db, auth, input, idempotencyKey);
    },
  };
}
