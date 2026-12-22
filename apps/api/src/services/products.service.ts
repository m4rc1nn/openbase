import {
  and,
  applyStockAdjustmentInTx,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  integrations,
  inventoryLevels,
  inventoryLots,
  inventoryReservations,
  isNotNull,
  isNull,
  lt,
  marketplaceOffers,
  or,
  productBundleComponents,
  productListings,
  products,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import { escapeLikePattern } from "../lib/sql";
import {
  InventoryMovementType,
  parseFeatureFlagsFromEnv,
  ProductStatus,
  ProductStockStatus,
  ProductVariantKind,
  type BulkEditProductsPreviewRequest,
  type BulkEditProductsPreviewResponse,
  type BulkEditProductsRequest,
  type BulkEditProductsResponse,
  type BulkUpdateProductStatusRequest,
  type BulkUpdateProductStatusResponse,
  type CreateProductListingRequest,
  type CreateProductRequest,
  type CreateProductVariantInput,
  type FeatureFlags,
  type ListProductsResponse,
  type ProductDetailResponse,
  type ProductListing,
  type ProductListQuery,
  type ProductSummary,
  type ProductVariant,
  type UpdateProductListingRequest,
  type UpdateProductRequest,
  type UpdateProductVariantRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import {
  isPgUniqueViolation,
  mapInventoryDomainError,
} from "../lib/inventory/errors";
import { decodeOrdersCursor, encodeOrdersCursor } from "./orders.service";
import {
  assertVariantsNotUsedInActiveBundlesInTx,
  validateAndReplaceBundleComponentsInTx,
} from "./bundles/bundles.service";
import {
  hydrateProductSummaries,
  NEAR_EXPIRY_CUTOFF_SQL,
  normalizeVariantAttributesOrThrow,
  toProductListingDto,
  validateInitialStockExpiresAtOrThrow,
} from "./products/hydration";
import {
  createProductListingOperation,
  deleteProductListingOperation,
  updateProductListingOperation,
} from "./products/listings";
import {
  bulkEditProductsOperation,
  bulkUpdateProductStatusOperation,
  previewBulkEditProductsOperation,
} from "./products/bulk-edit";

export interface ProductsService {
  listProducts(
    auth: AuthContext,
    query: ProductListQuery,
  ): Promise<ListProductsResponse>;
  getProductDetail(
    auth: AuthContext,
    id: string,
  ): Promise<ProductDetailResponse>;
  createProduct(
    auth: AuthContext,
    input: CreateProductRequest,
    correlationId?: string,
  ): Promise<ProductSummary>;
  updateProduct(
    auth: AuthContext,
    id: string,
    input: UpdateProductRequest,
  ): Promise<ProductSummary>;
  bulkUpdateProductStatus(
    auth: AuthContext,
    input: BulkUpdateProductStatusRequest,
  ): Promise<BulkUpdateProductStatusResponse>;
  previewBulkEditProducts(
    auth: AuthContext,
    input: BulkEditProductsPreviewRequest,
  ): Promise<BulkEditProductsPreviewResponse>;
  bulkEditProducts(
    auth: AuthContext,
    input: BulkEditProductsRequest,
    idempotencyKey?: string,
  ): Promise<BulkEditProductsResponse>;
  duplicateProduct(auth: AuthContext, id: string): Promise<ProductSummary>;
  deleteProduct(auth: AuthContext, id: string): Promise<void>;
  createVariant(
    auth: AuthContext,
    productId: string,
    input: CreateProductVariantInput,
  ): Promise<ProductVariant>;
  updateVariant(
    auth: AuthContext,
    productId: string,
    variantId: string,
    input: UpdateProductVariantRequest,
  ): Promise<ProductVariant>;
  deleteVariant(
    auth: AuthContext,
    productId: string,
    variantId: string,
  ): Promise<void>;
  createListing(
    auth: AuthContext,
    variantId: string,
    input: CreateProductListingRequest,
  ): Promise<ProductListing>;
  updateListing(
    auth: AuthContext,
    variantId: string,
    listingId: string,
    input: UpdateProductListingRequest,
  ): Promise<ProductListing>;
  deleteListing(
    auth: AuthContext,
    variantId: string,
    listingId: string,
  ): Promise<void>;
}

export function createDrizzleProductsService(
  db: DbClient,
  options?: {
    readonly getFeatureFlags?: () => FeatureFlags;
  },
): ProductsService {
  const getFeatureFlags =
    options?.getFeatureFlags ?? (() => parseFeatureFlagsFromEnv(process.env));
  return {
    async listProducts(
      auth: AuthContext,
      query: ProductListQuery,
    ): Promise<ListProductsResponse> {
      const limit = query.limit ?? 50;
      const conditions: SQL[] = [
        eq(products.accountId, auth.accountId),
        isNull(products.deletedAt),
      ];

      if (query.status) {
        conditions.push(eq(products.status, query.status));
      }

      if (query.kind) {
        const kindProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              isNull(productVariants.deletedAt),
              eq(productVariants.kind, query.kind),
            ),
          );
        conditions.push(inArray(products.id, kindProductIds));
      }

      if (query.search) {
        const pattern = `%${escapeLikePattern(query.search)}%`;
        const matchingProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              isNull(productVariants.deletedAt),
              or(
                ilike(productVariants.sku, pattern),
                ilike(productVariants.ean, pattern),
                ilike(productVariants.name, pattern),
              ),
            ),
          );

        const searchCond = or(
          ilike(products.name, pattern),
          inArray(products.id, matchingProductIds),
        );
        if (searchCond) {
          conditions.push(searchCond);
        }
      }

      if (query.integrationId) {
        const integrationProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .innerJoin(
            productListings,
            and(
              eq(productListings.variantId, productVariants.id),
              eq(productListings.accountId, productVariants.accountId),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              isNull(productVariants.deletedAt),
              eq(productListings.integrationId, query.integrationId),
            ),
          );
        conditions.push(inArray(products.id, integrationProductIds));
      }

      const effectiveStockStatus =
        query.stockStatus ??
        (query.hasLowStock ? ProductStockStatus.LOW_STOCK : undefined);

      if (effectiveStockStatus) {
        const bundleSellableSql = sql`COALESCE((
          SELECT MIN(
            FLOOR(
              GREATEST(0, COALESCE(comp_il.on_hand - comp_il.reserved - comp_il.safety_stock, 0))
              / pbc.quantity
            )
          )
          FROM product_bundle_components pbc
          INNER JOIN product_variants comp_v
            ON comp_v.account_id = pbc.account_id
            AND comp_v.id = pbc.component_variant_id
            AND comp_v.deleted_at IS NULL
          LEFT JOIN inventory_levels comp_il
            ON comp_il.account_id = comp_v.account_id
            AND comp_il.variant_id = comp_v.id
          WHERE pbc.account_id = ${productVariants.accountId}
            AND pbc.bundle_variant_id = ${productVariants.id}
        ), 0)`;

        let standardStockPred: SQL;
        let bundleStockPred: SQL;

        if (effectiveStockStatus === ProductStockStatus.IN_STOCK) {
          standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) > 0`;
          bundleStockPred = sql`${bundleSellableSql} > 0`;
        } else if (effectiveStockStatus === ProductStockStatus.LOW_STOCK) {
          standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) <= 0`;
          bundleStockPred = sql`${bundleSellableSql} <= 0`;
        } else {
          standardStockPred = sql`${inventoryLevels.id} IS NOT NULL AND (${inventoryLevels.onHand} - ${inventoryLevels.reserved}) <= 0`;
          bundleStockPred = sql`${bundleSellableSql} <= 0`;
        }

        const kindStockPred = or(
          and(
            eq(productVariants.kind, ProductVariantKind.STANDARD),
            standardStockPred,
          ),
          and(
            eq(productVariants.kind, ProductVariantKind.BUNDLE),
            bundleStockPred,
          ),
        );

        const stockProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .leftJoin(
            inventoryLevels,
            and(
              eq(inventoryLevels.variantId, productVariants.id),
              eq(inventoryLevels.accountId, productVariants.accountId),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              isNull(productVariants.deletedAt),
              kindStockPred,
            ),
          );
        conditions.push(inArray(products.id, stockProductIds));
      }

      if (query.nearExpiryOnly) {
        const nearExpiryProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .innerJoin(
            inventoryLots,
            and(
              eq(inventoryLots.variantId, productVariants.id),
              eq(inventoryLots.accountId, productVariants.accountId),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              isNull(productVariants.deletedAt),
              gt(inventoryLots.remainingQuantity, 0),
              isNotNull(inventoryLots.expiresAt),
              sql`${inventoryLots.expiresAt} <= ${NEAR_EXPIRY_CUTOFF_SQL}`,
            ),
          );
        conditions.push(inArray(products.id, nearExpiryProductIds));
      }

      const baseConditions = [...conditions];

      if (query.cursor) {
        const decoded = decodeOrdersCursor(query.cursor);
        const cursorCond = or(
          lt(products.createdAt, decoded.createdAt),
          and(
            eq(products.createdAt, decoded.createdAt),
            lt(products.id, decoded.id),
          ),
        );
        if (cursorCond) {
          conditions.push(cursorCond);
        }
      }

      const [rows, totalCountRow] = await Promise.all([
        db
          .select()
          .from(products)
          .where(and(...conditions))
          .orderBy(desc(products.createdAt), desc(products.id))
          .limit(limit + 1),
        !query.cursor
          ? db
              .select({ count: sql<number>`COUNT(*)::integer` })
              .from(products)
              .where(and(...baseConditions))
              .then((res) => res[0]?.count ?? 0)
          : Promise.resolve(undefined),
      ]);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];

      const data = await hydrateProductSummaries(db, auth.accountId, pageRows);

      const [summaryRow] = await db
        .select({
          nearExpiryProductsCount: sql<number>`COUNT(DISTINCT ${products.id})::integer`,
          nearExpiryVariantsCount: sql<number>`COUNT(DISTINCT ${productVariants.id})::integer`,
        })
        .from(inventoryLots)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, inventoryLots.variantId),
            eq(productVariants.accountId, inventoryLots.accountId),
          ),
        )
        .innerJoin(
          products,
          and(
            eq(products.id, productVariants.productId),
            eq(products.accountId, productVariants.accountId),
          ),
        )
        .where(
          and(
            eq(inventoryLots.accountId, auth.accountId),
            eq(products.status, ProductStatus.ACTIVE),
            isNull(products.deletedAt),
            isNull(productVariants.deletedAt),
            gt(inventoryLots.remainingQuantity, 0),
            isNotNull(inventoryLots.expiresAt),
            sql`${inventoryLots.expiresAt} <= ${NEAR_EXPIRY_CUTOFF_SQL}`,
          ),
        );

      return {
        data,
        pageInfo: {
          nextCursor:
            hasMore && lastRow
              ? encodeOrdersCursor(lastRow.createdAt, lastRow.id)
              : null,
          hasMore,
          limit,
          ...(totalCountRow !== undefined ? { totalCount: totalCountRow } : {}),
        },
        summary: {
          nearExpiryProductsCount: Number(
            summaryRow?.nearExpiryProductsCount ?? 0,
          ),
          nearExpiryVariantsCount: Number(
            summaryRow?.nearExpiryVariantsCount ?? 0,
          ),
        },
      };
    },

    async getProductDetail(
      auth: AuthContext,
      id: string,
    ): Promise<ProductDetailResponse> {
      const [productRow] = await db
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

      if (!productRow) {
        throw new NotFoundError(`Product '${id}' not found.`);
      }

      const summaries = await hydrateProductSummaries(db, auth.accountId, [
        productRow,
      ]);
      const product = summaries[0];
      if (!product) {
        throw new NotFoundError(`Product '${id}' not found.`);
      }

      const variantIds = product.variants.map((v) => v.id);
      const listingRows =
        variantIds.length > 0
          ? await db
              .select({
                listing: productListings,
                integrationName: integrations.name,
                integrationProvider: integrations.provider,
                integrationConfig: integrations.config,
                offerName: marketplaceOffers.name,
                offerImageUrl: marketplaceOffers.imageUrl,
                offerPriceGross: marketplaceOffers.priceGross,
                offerCurrency: marketplaceOffers.currency,
                offerPublicationStatus: marketplaceOffers.publicationStatus,
                offerAvailableStock: marketplaceOffers.availableStock,
                offerEan: marketplaceOffers.ean,
              })
              .from(productListings)
              .innerJoin(
                integrations,
                and(
                  eq(integrations.id, productListings.integrationId),
                  eq(integrations.accountId, productListings.accountId),
                ),
              )
              .leftJoin(
                marketplaceOffers,
                and(
                  eq(marketplaceOffers.accountId, productListings.accountId),
                  eq(
                    marketplaceOffers.integrationId,
                    productListings.integrationId,
                  ),
                  eq(
                    marketplaceOffers.externalOfferId,
                    productListings.externalOfferId,
                  ),
                ),
              )
              .where(
                and(
                  eq(productListings.accountId, auth.accountId),
                  inArray(productListings.variantId, variantIds),
                ),
              )
              .orderBy(asc(productListings.createdAt))
          : [];

      return {
        product,
        listings: listingRows.map((row) =>
          toProductListingDto(
            row.listing,
            {
              name: row.integrationName,
              provider: row.integrationProvider,
              config: row.integrationConfig,
            },
            row.offerName !== null
              ? {
                  name: row.offerName,
                  imageUrl: row.offerImageUrl,
                  priceGross: row.offerPriceGross ?? "0.00",
                  currency: row.offerCurrency ?? "PLN",
                  publicationStatus: row.offerPublicationStatus ?? "ACTIVE",
                  availableStock: row.offerAvailableStock ?? 0,
                  ean: row.offerEan,
                }
              : null,
          ),
        ),
      };
    },

    async createProduct(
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
            const variantKind =
              variantInput.kind ?? ProductVariantKind.STANDARD;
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
              safetyStock: 0,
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
            } else if (
              variantInput.initialStock &&
              variantInput.initialStock > 0
            ) {
              await applyStockAdjustmentInTx(tx, {
                accountId: auth.accountId,
                actorId: auth.actorId,
                actorType: auth.actorType,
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

        const detail = await this.getProductDetail(auth, productId);
        return detail.product;
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ConflictError(
            "A product variant with one of the provided SKUs already exists.",
          );
        }
        mapInventoryDomainError(err);
      }
    },

    async updateProduct(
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

      const detail = await this.getProductDetail(auth, id);
      return detail.product;
    },

    async bulkUpdateProductStatus(
      auth: AuthContext,
      input: BulkUpdateProductStatusRequest,
    ): Promise<BulkUpdateProductStatusResponse> {
      return bulkUpdateProductStatusOperation(db, auth, input);
    },

    async duplicateProduct(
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
                    ilike(
                      productVariants.sku,
                      `${escapeLikePattern(copyBase)}%`,
                    ),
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
                safetyStock: 0,
                stockVersion: 0,
              });

              if (srcVariant.kind === ProductVariantKind.BUNDLE) {
                const srcComponents = await tx
                  .select({
                    componentVariantId:
                      productBundleComponents.componentVariantId,
                    quantity: productBundleComponents.quantity,
                  })
                  .from(productBundleComponents)
                  .where(
                    and(
                      eq(productBundleComponents.accountId, auth.accountId),
                      eq(
                        productBundleComponents.bundleVariantId,
                        srcVariant.id,
                      ),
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

          const detail = await this.getProductDetail(auth, newProductId);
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
    },

    async deleteProduct(auth: AuthContext, id: string): Promise<void> {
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
            throw new ConflictError(
              "Cannot delete product with linked marketplace listings. Unlink listings or archive it instead.",
            );
          }

          await assertVariantsNotUsedInActiveBundlesInTx(
            tx,
            auth.accountId,
            variantIds,
            variantIds,
          );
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
    },

    async createVariant(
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
            safetyStock: 0,
            stockVersion: 0,
          });

          if (
            variantKind === ProductVariantKind.BUNDLE &&
            input.bundleComponents
          ) {
            await validateAndReplaceBundleComponentsInTx(tx, {
              accountId: auth.accountId,
              bundleVariantId: createdVariant.id,
              components: input.bundleComponents,
            });
          } else if (input.initialStock && input.initialStock > 0) {
            await applyStockAdjustmentInTx(tx, {
              accountId: auth.accountId,
              actorId: auth.actorId,
              actorType: auth.actorType,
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

        const detail = await this.getProductDetail(auth, productId);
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
    },

    async updateVariant(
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
            widthMm:
              input.widthMm === undefined ? existing.widthMm : input.widthMm,
            heightMm:
              input.heightMm === undefined ? existing.heightMm : input.heightMm,
            attributes: nextAttributes,
            updatedAt: new Date(),
          })
          .where(eq(productVariants.id, variantId));

        const detail = await this.getProductDetail(auth, productId);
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
    },

    async deleteVariant(
      auth: AuthContext,
      productId: string,
      variantId: string,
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

        if (activeVariants.length <= 1) {
          throw new ConflictError(
            "Cannot delete the last remaining variant of a product. Archive or delete the product instead.",
          );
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
          throw new ConflictError(
            "Cannot delete variant with linked marketplace listings.",
          );
        }

        await assertVariantsNotUsedInActiveBundlesInTx(tx, auth.accountId, [
          variantId,
        ]);

        const now = new Date();
        await tx
          .update(productVariants)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(productVariants.id, variantId));
      });
    },

    async createListing(
      auth: AuthContext,
      variantId: string,
      input: CreateProductListingRequest,
    ): Promise<ProductListing> {
      return createProductListingOperation(
        db,
        getFeatureFlags,
        auth,
        variantId,
        input,
      );
    },

    async updateListing(
      auth: AuthContext,
      variantId: string,
      listingId: string,
      input: UpdateProductListingRequest,
    ): Promise<ProductListing> {
      return updateProductListingOperation(
        db,
        getFeatureFlags,
        auth,
        variantId,
        listingId,
        input,
      );
    },

    async deleteListing(
      auth: AuthContext,
      variantId: string,
      listingId: string,
    ): Promise<void> {
      return deleteProductListingOperation(db, auth, variantId, listingId);
    },

    async previewBulkEditProducts(
      auth: AuthContext,
      input: BulkEditProductsPreviewRequest,
    ): Promise<BulkEditProductsPreviewResponse> {
      return previewBulkEditProductsOperation(db, getFeatureFlags, auth, input);
    },

    async bulkEditProducts(
      auth: AuthContext,
      input: BulkEditProductsRequest,
      idempotencyKey?: string,
    ): Promise<BulkEditProductsResponse> {
      return bulkEditProductsOperation(
        db,
        getFeatureFlags,
        auth,
        input,
        idempotencyKey,
      );
    },
  };
}
