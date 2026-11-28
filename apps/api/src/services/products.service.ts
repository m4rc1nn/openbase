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
  inventoryLevels,
  inventoryReservations,
  isNull,
  lt,
  or,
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
  type CreateProductListingRequest,
  type CreateProductRequest,
  type CreateProductVariantInput,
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

  const listingCounts =
    variantIds.length > 0
      ? await dbOrTx
          .select({
            variantId: productListings.variantId,
            count: sql<number>`count(*)::int`,
          })
          .from(productListings)
          .where(
            and(
              eq(productListings.accountId, accountId),
              inArray(productListings.variantId, variantIds),
            ),
          )
          .groupBy(productListings.variantId)
      : [];

  const revMap = new Map(revisions.map((r) => [r.variantId, r.revision]));
  const listingCountMap = new Map(
    listingCounts.map((c) => [c.variantId, c.count]),
  );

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

  return productRows.map((p) => ({
    id: p.id,
    accountId: p.accountId,
    name: p.name,
    description: p.description,
    category: p.category,
    status: toProductStatus(p.status),
    metadata: p.metadata,
    variants: variantsByProduct.get(p.id) ?? [],
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }));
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

      if (query.hasLowStock) {
        const lowStockProductIds = db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .innerJoin(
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
              sql`(${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) <= 0`,
            ),
          );
        conditions.push(inArray(products.id, lowStockProductIds));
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
  };
}
