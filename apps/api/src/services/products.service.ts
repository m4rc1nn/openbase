import { createHash } from "node:crypto";
import {
  and,
  applyStockAdjustmentInTx,
  asc,
  desc,
  enqueueListingInventorySyncsForVariantInTx,
  ensureDefaultWarehouseInTx,
  eq,
  ilike,
  inArray,
  integrations,
  InventoryDomainError,
  inventoryLevels,
  inventoryReservations,
  isNull,
  lt,
  or,
  productBulkEdits,
  productListings,
  products,
  productVariants,
  sql,
  variantInventoryRevisions,
  warehouses,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  computeSellableStock,
  computeUnreservedStock,
  InventoryMovementType,
  ProductStatus,
  ProductStockStatus,
  type BulkEditProductLatestValues,
  type BulkEditProductPreviewRow,
  type BulkEditProductRowResult,
  type BulkEditProductsPreviewRequest,
  type BulkEditProductsPreviewResponse,
  type BulkEditProductsRequest,
  type BulkEditProductsResponse,
  type BulkUpdateProductStatusRequest,
  type BulkUpdateProductStatusResponse,
  type CreateProductListingRequest,
  type CreateProductRequest,
  type CreateProductVariantInput,
  type ListProductsResponse,
  type ProductDetailResponse,
  type ProductLinkedIntegrationSummary,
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

function toProductStatus(status: string): ProductStatus {
  return status === ProductStatus.ARCHIVED
    ? ProductStatus.ARCHIVED
    : ProductStatus.ACTIVE;
}

function toProductListingDto(
  row: typeof productListings.$inferSelect,
  integration?: { name: string; provider: string },
): ProductListing {
  return {
    id: row.id,
    accountId: row.accountId,
    variantId: row.variantId,
    integrationId: row.integrationId,
    integrationName: integration?.name,
    integrationProvider: integration?.provider,
    externalOfferId: row.externalOfferId,
    externalSku: row.externalSku,
    syncStockEnabled: row.syncStockEnabled,
    requestedVersion: row.requestedVersion,
    lastSyncedVersion: row.lastSyncedVersion,
    lastSyncedStock: row.lastSyncedStock,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastSyncError: row.lastSyncError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function hydrateProductSummaries(
  dbOrTx: Pick<DbClient, "select">,
  accountId: string,
  productRows: Array<typeof products.$inferSelect>,
): Promise<ProductSummary[]> {
  if (productRows.length === 0) {
    return [];
  }

  const productIds = productRows.map((p) => p.id);
  const variantRows = await dbOrTx
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        inArray(productVariants.productId, productIds),
        isNull(productVariants.deletedAt),
      ),
    )
    .orderBy(asc(productVariants.createdAt), asc(productVariants.id));

  const variantIds = variantRows.map((v) => v.id);

  const revisions =
    variantIds.length > 0
      ? await dbOrTx
          .select()
          .from(variantInventoryRevisions)
          .where(
            and(
              eq(variantInventoryRevisions.accountId, accountId),
              inArray(variantInventoryRevisions.variantId, variantIds),
            ),
          )
      : [];

  const levels =
    variantIds.length > 0
      ? await dbOrTx
          .select({
            variantId: inventoryLevels.variantId,
            onHand: inventoryLevels.onHand,
            reserved: inventoryLevels.reserved,
            safetyStock: inventoryLevels.safetyStock,
          })
          .from(inventoryLevels)
          .innerJoin(
            warehouses,
            and(
              eq(warehouses.id, inventoryLevels.warehouseId),
              eq(warehouses.accountId, inventoryLevels.accountId),
            ),
          )
          .where(
            and(
              eq(inventoryLevels.accountId, accountId),
              inArray(inventoryLevels.variantId, variantIds),
              eq(warehouses.isActive, true),
              isNull(warehouses.deletedAt),
            ),
          )
      : [];

  const listingIntegrations =
    variantIds.length > 0
      ? await dbOrTx
          .select({
            variantId: productListings.variantId,
            integrationId: integrations.id,
            integrationName: integrations.name,
            integrationProvider: integrations.provider,
          })
          .from(productListings)
          .innerJoin(
            integrations,
            and(
              eq(integrations.id, productListings.integrationId),
              eq(integrations.accountId, productListings.accountId),
            ),
          )
          .where(
            and(
              eq(productListings.accountId, accountId),
              inArray(productListings.variantId, variantIds),
            ),
          )
      : [];

  const revMap = new Map(revisions.map((r) => [r.variantId, r.revision]));
  const listingCountMap = new Map<string, number>();
  const variantProductMap = new Map(
    variantRows.map((v) => [v.id, v.productId]),
  );
  const integrationsByProduct = new Map<
    string,
    Map<string, ProductLinkedIntegrationSummary>
  >();

  for (const row of listingIntegrations) {
    listingCountMap.set(
      row.variantId,
      (listingCountMap.get(row.variantId) ?? 0) + 1,
    );
    const prodId = variantProductMap.get(row.variantId);
    if (prodId) {
      let prodIntMap = integrationsByProduct.get(prodId);
      if (!prodIntMap) {
        prodIntMap = new Map();
        integrationsByProduct.set(prodId, prodIntMap);
      }
      if (!prodIntMap.has(row.integrationId)) {
        prodIntMap.set(row.integrationId, {
          integrationId: row.integrationId,
          name: row.integrationName,
          provider: row.integrationProvider,
        });
      }
    }
  }

  const totalsMap = new Map<
    string,
    {
      onHand: number;
      reserved: number;
      unreserved: number;
      sellable: number;
    }
  >();

  for (const lvl of levels) {
    const cur = totalsMap.get(lvl.variantId) ?? {
      onHand: 0,
      reserved: 0,
      unreserved: 0,
      sellable: 0,
    };
    cur.onHand += lvl.onHand;
    cur.reserved += lvl.reserved;
    cur.unreserved += computeUnreservedStock(lvl.onHand, lvl.reserved);
    cur.sellable += computeSellableStock(
      lvl.onHand,
      lvl.reserved,
      lvl.safetyStock,
    );
    totalsMap.set(lvl.variantId, cur);
  }

  const variantsByProduct = new Map<string, ProductVariant[]>();
  for (const v of variantRows) {
    const totals = totalsMap.get(v.id) ?? {
      onHand: 0,
      reserved: 0,
      unreserved: 0,
      sellable: 0,
    };
    const dto: ProductVariant = {
      id: v.id,
      accountId: v.accountId,
      productId: v.productId,
      sku: v.sku,
      ean: v.ean,
      name: v.name,
      priceGross: v.priceGross,
      currency: v.currency,
      vatRate: v.vatRate,
      weightGrams: v.weightGrams,
      lengthMm: v.lengthMm,
      widthMm: v.widthMm,
      heightMm: v.heightMm,
      attributes: v.attributes,
      aggregateRevision: revMap.get(v.id) ?? 0,
      totalOnHand: totals.onHand,
      totalReserved: totals.reserved,
      totalUnreserved: totals.unreserved,
      totalSellable: totals.sellable,
      listingsCount: listingCountMap.get(v.id) ?? 0,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    };
    const arr = variantsByProduct.get(v.productId) ?? [];
    arr.push(dto);
    variantsByProduct.set(v.productId, arr);
  }

  return productRows.map((p) => {
    const linkedMap = integrationsByProduct.get(p.id);
    return {
      id: p.id,
      accountId: p.accountId,
      name: p.name,
      description: p.description,
      category: p.category,
      status: toProductStatus(p.status),
      metadata: p.metadata,
      variants: variantsByProduct.get(p.id) ?? [],
      linkedIntegrations: linkedMap ? Array.from(linkedMap.values()) : [],
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  });
}

export function createDrizzleProductsService(db: DbClient): ProductsService {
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

      if (query.search) {
        const pattern = `%${query.search}%`;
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

      if (query.warehouseId || effectiveStockStatus) {
        const levelConditions: SQL[] = [
          eq(productVariants.accountId, auth.accountId),
          isNull(productVariants.deletedAt),
          eq(warehouses.isActive, true),
          isNull(warehouses.deletedAt),
        ];

        if (query.warehouseId) {
          levelConditions.push(
            eq(inventoryLevels.warehouseId, query.warehouseId),
          );
        }

        if (effectiveStockStatus === ProductStockStatus.IN_STOCK) {
          levelConditions.push(
            sql`(${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) > 0`,
          );
        } else if (effectiveStockStatus === ProductStockStatus.LOW_STOCK) {
          levelConditions.push(
            sql`(${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) <= 0`,
          );
        } else if (effectiveStockStatus === ProductStockStatus.OUT_OF_STOCK) {
          levelConditions.push(
            sql`(${inventoryLevels.onHand} - ${inventoryLevels.reserved}) <= 0`,
          );
        }

        const stockProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .innerJoin(
            inventoryLevels,
            and(
              eq(inventoryLevels.variantId, productVariants.id),
              eq(inventoryLevels.accountId, productVariants.accountId),
            ),
          )
          .innerJoin(
            warehouses,
            and(
              eq(warehouses.id, inventoryLevels.warehouseId),
              eq(warehouses.accountId, inventoryLevels.accountId),
            ),
          )
          .where(and(...levelConditions));
        conditions.push(inArray(products.id, stockProductIds));
      }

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

      const rows = await db
        .select()
        .from(products)
        .where(and(...conditions))
        .orderBy(desc(products.createdAt), desc(products.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];

      const data = await hydrateProductSummaries(db, auth.accountId, pageRows);

      return {
        data,
        pageInfo: {
          nextCursor:
            hasMore && lastRow
              ? encodeOrdersCursor(lastRow.createdAt, lastRow.id)
              : null,
          hasMore,
          limit,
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
              })
              .from(productListings)
              .innerJoin(
                integrations,
                and(
                  eq(integrations.id, productListings.integrationId),
                  eq(integrations.accountId, productListings.accountId),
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
          toProductListingDto(row.listing, {
            name: row.integrationName,
            provider: row.integrationProvider,
          }),
        ),
      };
    },

    async createProduct(
      auth: AuthContext,
      input: CreateProductRequest,
    ): Promise<ProductSummary> {
      try {
        const productId = await db.transaction(async (tx) => {
          const defaultWh = await ensureDefaultWarehouseInTx(
            tx,
            auth.accountId,
          );
          const now = new Date();

          const [createdProduct] = await tx
            .insert(products)
            .values({
              accountId: auth.accountId,
              name: input.name,
              description: input.description ?? null,
              category: input.category ?? null,
              status: input.status ?? ProductStatus.ACTIVE,
              metadata: input.metadata ?? {},
              updatedAt: now,
            })
            .returning({ id: products.id });

          if (!createdProduct) {
            throw new Error("Failed to create product.");
          }

          for (const variantInput of input.variants) {
            const [createdVariant] = await tx
              .insert(productVariants)
              .values({
                accountId: auth.accountId,
                productId: createdProduct.id,
                sku: variantInput.sku,
                ean: variantInput.ean ?? null,
                name: variantInput.name,
                priceGross: variantInput.priceGross.toFixed(2),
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
                attributes: variantInput.attributes ?? {},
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
              warehouseId: defaultWh.id,
              variantId: createdVariant.id,
              onHand: 0,
              reserved: 0,
              safetyStock: 0,
              stockVersion: 0,
            });

            if (variantInput.initialStock && variantInput.initialStock > 0) {
              await applyStockAdjustmentInTx(tx, {
                accountId: auth.accountId,
                actorId: auth.actorId,
                actorType: auth.actorType,
                input: {
                  mode: "DELTA",
                  warehouseId: defaultWh.id,
                  variantId: createdVariant.id,
                  movementType: InventoryMovementType.RECEIPT,
                  delta: variantInput.initialStock,
                  reason: "Initial stock on product creation",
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

            const defaultWh = await ensureDefaultWarehouseInTx(
              tx,
              auth.accountId,
            );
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
                    ilike(productVariants.sku, `${copyBase}%`),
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
                  sku: candidateSku,
                  ean: null,
                  name: srcVariant.name,
                  priceGross: srcVariant.priceGross,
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
                warehouseId: defaultWh.id,
                variantId: createdVariant.id,
                onHand: 0,
                reserved: 0,
                safetyStock: 0,
                stockVersion: 0,
              });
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
          );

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

          const defaultWh = await ensureDefaultWarehouseInTx(
            tx,
            auth.accountId,
          );
          const now = new Date();

          const [createdVariant] = await tx
            .insert(productVariants)
            .values({
              accountId: auth.accountId,
              productId,
              sku: input.sku,
              ean: input.ean ?? null,
              name: input.name,
              priceGross: input.priceGross.toFixed(2),
              currency: input.currency ?? "PLN",
              vatRate:
                input.vatRate !== undefined && input.vatRate !== null
                  ? input.vatRate.toFixed(2)
                  : null,
              weightGrams: input.weightGrams ?? null,
              lengthMm: input.lengthMm ?? null,
              widthMm: input.widthMm ?? null,
              heightMm: input.heightMm ?? null,
              attributes: input.attributes ?? {},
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
            warehouseId: defaultWh.id,
            variantId: createdVariant.id,
            onHand: 0,
            reserved: 0,
            safetyStock: 0,
            stockVersion: 0,
          });

          if (input.initialStock && input.initialStock > 0) {
            await applyStockAdjustmentInTx(tx, {
              accountId: auth.accountId,
              actorId: auth.actorId,
              actorType: auth.actorType,
              input: {
                mode: "DELTA",
                warehouseId: defaultWh.id,
                variantId: createdVariant.id,
                movementType: InventoryMovementType.RECEIPT,
                delta: input.initialStock,
                reason: "Initial stock on variant creation",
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

        await db
          .update(productVariants)
          .set({
            sku: input.sku ?? existing.sku,
            ean: input.ean === undefined ? existing.ean : input.ean,
            name: input.name ?? existing.name,
            priceGross:
              input.priceGross !== undefined
                ? input.priceGross.toFixed(2)
                : existing.priceGross,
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
            attributes: input.attributes ?? existing.attributes,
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
        const [existing] = await tx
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
          .for("update");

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
      try {
        return await db.transaction(async (tx) => {
          const [variant] = await tx
            .select({ id: productVariants.id })
            .from(productVariants)
            .where(
              and(
                eq(productVariants.accountId, auth.accountId),
                eq(productVariants.id, variantId),
                isNull(productVariants.deletedAt),
              ),
            )
            .limit(1);

          if (!variant) {
            throw new NotFoundError(`Variant '${variantId}' not found.`);
          }

          const [integration] = await tx
            .select()
            .from(integrations)
            .where(
              and(
                eq(integrations.accountId, auth.accountId),
                eq(integrations.id, input.integrationId),
              ),
            )
            .limit(1);

          if (!integration) {
            throw new NotFoundError(
              `Integration '${input.integrationId}' not found.`,
            );
          }

          if (integration.type !== "MARKETPLACE") {
            throw new UnprocessableEntityError(
              "Product listings can only be linked to MARKETPLACE integrations.",
            );
          }

          const [revRow] = await tx
            .select({ revision: variantInventoryRevisions.revision })
            .from(variantInventoryRevisions)
            .where(
              and(
                eq(variantInventoryRevisions.accountId, auth.accountId),
                eq(variantInventoryRevisions.variantId, variantId),
              ),
            )
            .limit(1);

          const currentRevision = revRow?.revision ?? 0;
          const syncEnabled = input.syncStockEnabled ?? true;

          const [created] = await tx
            .insert(productListings)
            .values({
              accountId: auth.accountId,
              variantId,
              integrationId: input.integrationId,
              externalOfferId: input.externalOfferId,
              externalSku: input.externalSku ?? null,
              syncStockEnabled: syncEnabled,
              requestedVersion: syncEnabled ? currentRevision : 0,
            })
            .returning();

          if (!created) {
            throw new Error("Failed to create product listing.");
          }

          if (syncEnabled && integration.status === "ACTIVE") {
            await enqueueListingInventorySyncsForVariantInTx(
              tx,
              auth.accountId,
              variantId,
              currentRevision,
            );
          }

          return toProductListingDto(created, {
            name: integration.name,
            provider: integration.provider,
          });
        });
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ConflictError(
            `External offer '${input.externalOfferId}' is already linked on this integration.`,
          );
        }
        throw err;
      }
    },

    async updateListing(
      auth: AuthContext,
      variantId: string,
      listingId: string,
      input: UpdateProductListingRequest,
    ): Promise<ProductListing> {
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(productListings)
          .where(
            and(
              eq(productListings.accountId, auth.accountId),
              eq(productListings.variantId, variantId),
              eq(productListings.id, listingId),
            ),
          )
          .for("update");

        if (!existing) {
          throw new NotFoundError(`Product listing '${listingId}' not found.`);
        }

        const nextSyncEnabled =
          input.syncStockEnabled ?? existing.syncStockEnabled;

        const [updated] = await tx
          .update(productListings)
          .set({
            externalSku:
              input.externalSku === undefined
                ? existing.externalSku
                : input.externalSku,
            syncStockEnabled: nextSyncEnabled,
            updatedAt: new Date(),
          })
          .where(eq(productListings.id, listingId))
          .returning();

        const [integration] = await tx
          .select({ name: integrations.name, provider: integrations.provider })
          .from(integrations)
          .where(eq(integrations.id, existing.integrationId))
          .limit(1);

        if (nextSyncEnabled && !existing.syncStockEnabled) {
          const [revRow] = await tx
            .select({ revision: variantInventoryRevisions.revision })
            .from(variantInventoryRevisions)
            .where(
              and(
                eq(variantInventoryRevisions.accountId, auth.accountId),
                eq(variantInventoryRevisions.variantId, variantId),
              ),
            )
            .limit(1);
          await enqueueListingInventorySyncsForVariantInTx(
            tx,
            auth.accountId,
            variantId,
            revRow?.revision ?? 0,
          );
        }

        return toProductListingDto(updated ?? existing, integration);
      });
    },

    async deleteListing(
      auth: AuthContext,
      variantId: string,
      listingId: string,
    ): Promise<void> {
      const deleted = await db
        .delete(productListings)
        .where(
          and(
            eq(productListings.accountId, auth.accountId),
            eq(productListings.variantId, variantId),
            eq(productListings.id, listingId),
          ),
        )
        .returning({ id: productListings.id });

      if (deleted.length === 0) {
        throw new NotFoundError(`Product listing '${listingId}' not found.`);
      }
    },

    async previewBulkEditProducts(
      auth: AuthContext,
      input: BulkEditProductsPreviewRequest,
    ): Promise<BulkEditProductsPreviewResponse> {
      const canEditCatalog = auth.scopes.includes("products:write");
      const canEditStock = auth.scopes.includes("inventory:write");
      const canReadStock =
        canEditStock || auth.scopes.includes("inventory:read");

      const warehouse = input.warehouseId
        ? ((
            await db
              .select({ id: warehouses.id, name: warehouses.name })
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.accountId, auth.accountId),
                  eq(warehouses.id, input.warehouseId),
                ),
              )
              .limit(1)
          )[0] ?? null)
        : ((
            await db
              .select({ id: warehouses.id, name: warehouses.name })
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.accountId, auth.accountId),
                  eq(warehouses.isActive, true),
                ),
              )
              .orderBy(desc(warehouses.isDefault), asc(warehouses.name))
              .limit(1)
          )[0] ?? null);

      if (input.warehouseId && !warehouse) {
        throw new NotFoundError(`Warehouse '${input.warehouseId}' not found.`);
      }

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
          warehouseId: warehouse?.id ?? null,
          warehouseName: warehouse?.name ?? null,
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

      if (canReadStock && warehouse && variantIds.length > 0) {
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
              eq(inventoryLevels.warehouseId, warehouse.id),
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
          stockOnHand: canReadStock && warehouse ? (level?.onHand ?? 0) : null,
          stockReserved:
            canReadStock && warehouse ? (level?.reserved ?? 0) : null,
          stockVersion:
            canReadStock && warehouse ? (level?.stockVersion ?? 0) : null,
        };
      });

      return {
        warehouseId: warehouse?.id ?? null,
        warehouseName: warehouse?.name ?? null,
        canEditCatalog,
        canEditStock,
        rows,
      };
    },

    async bulkEditProducts(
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
      const hasStockEdit = input.rows.some(
        (r) => r.stockQuantity !== undefined,
      );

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
      if (hasStockEdit && !input.warehouseId) {
        throw new UnprocessableEntityError(
          "warehouseId is required when editing stock quantities.",
        );
      }
      if (
        hasStockEdit &&
        input.rows.some(
          (r) =>
            r.stockQuantity !== undefined &&
            r.expectedStockVersion === undefined,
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
        if (input.warehouseId) {
          const [lvl] = await db
            .select({
              onHand: inventoryLevels.onHand,
              stockVersion: inventoryLevels.stockVersion,
            })
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.accountId, auth.accountId),
                eq(inventoryLevels.warehouseId, input.warehouseId),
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
              throw new RowValidationError(
                `Variant '${row.variantId}' not found.`,
              );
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

            if (row.stockQuantity !== undefined && input.warehouseId) {
              try {
                await applyStockAdjustmentInTx(tx, {
                  accountId: auth.accountId,
                  actorId: auth.actorId,
                  actorType: auth.actorType,
                  input: {
                    mode: "SET",
                    warehouseId: input.warehouseId,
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

          const latestValues = await loadLatestValues(
            row.productId,
            row.variantId,
          );
          updatedCount += 1;
          results.push({
            productId: row.productId,
            variantId: row.variantId,
            status: "UPDATED",
            latestValues,
          });
        } catch (err) {
          const latestValues = await loadLatestValues(
            row.productId,
            row.variantId,
          );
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
    },

    async previewBulkEditProducts(
      auth: AuthContext,
      input: BulkEditProductsPreviewRequest,
    ): Promise<BulkEditProductsPreviewResponse> {
      const canEditCatalog = auth.scopes.includes("products:write");
      const canEditStock = auth.scopes.includes("inventory:write");
      const canReadStock =
        canEditStock || auth.scopes.includes("inventory:read");

      const warehouse = input.warehouseId
        ? (
            await db
              .select({ id: warehouses.id, name: warehouses.name })
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.accountId, auth.accountId),
                  eq(warehouses.id, input.warehouseId),
                ),
              )
              .limit(1)
          )[0] ?? null
        : (
            await db
              .select({ id: warehouses.id, name: warehouses.name })
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.accountId, auth.accountId),
                  eq(warehouses.isActive, true),
                ),
              )
              .orderBy(desc(warehouses.isDefault), asc(warehouses.name))
              .limit(1)
          )[0] ?? null;

      if (input.warehouseId && !warehouse) {
        throw new NotFoundError(`Warehouse '${input.warehouseId}' not found.`);
      }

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
          warehouseId: warehouse?.id ?? null,
          warehouseName: warehouse?.name ?? null,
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

      if (canReadStock && warehouse && variantIds.length > 0) {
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
              eq(inventoryLevels.warehouseId, warehouse.id),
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
          stockOnHand:
            canReadStock && warehouse ? (level?.onHand ?? 0) : null,
          stockReserved:
            canReadStock && warehouse ? (level?.reserved ?? 0) : null,
          stockVersion:
            canReadStock && warehouse ? (level?.stockVersion ?? 0) : null,
        };
      });

      return {
        warehouseId: warehouse?.id ?? null,
        warehouseName: warehouse?.name ?? null,
        canEditCatalog,
        canEditStock,
        rows,
      };
    },

    async bulkEditProducts(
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
      const hasStockEdit = input.rows.some(
        (r) => r.stockQuantity !== undefined,
      );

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
      if (hasStockEdit && !input.warehouseId) {
        throw new UnprocessableEntityError(
          "warehouseId is required when editing stock quantities.",
        );
      }
      if (
        hasStockEdit &&
        input.rows.some(
          (r) =>
            r.stockQuantity !== undefined &&
            r.expectedStockVersion === undefined,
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
        if (input.warehouseId) {
          const [lvl] = await db
            .select({
              onHand: inventoryLevels.onHand,
              stockVersion: inventoryLevels.stockVersion,
            })
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.accountId, auth.accountId),
                eq(inventoryLevels.warehouseId, input.warehouseId),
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
              throw new RowValidationError(
                `Variant '${row.variantId}' not found.`,
              );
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

            if (row.stockQuantity !== undefined && input.warehouseId) {
              try {
                await applyStockAdjustmentInTx(tx, {
                  accountId: auth.accountId,
                  actorId: auth.actorId,
                  actorType: auth.actorType,
                  input: {
                    mode: "SET",
                    warehouseId: input.warehouseId,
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

          const latestValues = await loadLatestValues(
            row.productId,
            row.variantId,
          );
          updatedCount += 1;
          results.push({
            productId: row.productId,
            variantId: row.variantId,
            status: "UPDATED",
            latestValues,
          });
        } catch (err) {
          const latestValues = await loadLatestValues(
            row.productId,
            row.variantId,
          );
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
    },
  };
}
