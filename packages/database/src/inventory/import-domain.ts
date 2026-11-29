import { and, eq, isNull } from "drizzle-orm";
import {
  computeSellableStock,
  InventoryMovementType,
  InventoryReferenceType,
  ProductStatus,
  SkuMappingPolicy,
  type ImportRunConflict,
} from "@openbase/contracts";
import type { DbClient } from "../client";
import { importRunOffers } from "../schema/import-runs";
import {
  inventoryLevels,
  variantInventoryRevisions,
} from "../schema/inventory";
import { productListings } from "../schema/product-listings";
import { products, productVariants } from "../schema/products";
import { warehouses } from "../schema/warehouses";
import {
  applyStockAdjustmentInTx,
  ensureDefaultWarehouseInTx,
  type DbExecutor,
} from "./domain";

export interface ImportedOfferInput {
  externalOfferId: string;
  externalSku: string | null;
  name: string;
  ean: string | null;
  priceGross: string;
  currency: string;
  vatRate: string | null;
  stock: number;
}

export interface PersistOfferOutcome {
  outcome:
    | "CREATED_PRODUCT_AND_LISTING"
    | "LINKED_EXISTING_VARIANT"
    | "SKIPPED_EXISTING_LISTING";
  variantId: string;
  listingId: string;
}

export function resolveImportVariantSku(params: {
  externalOfferId: string;
  externalSku: string | null;
  skuMappingPolicy: SkuMappingPolicy;
}): { sku: string; skuGenerated: boolean } {
  if (
    params.skuMappingPolicy === SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU &&
    params.externalSku &&
    params.externalSku.trim().length > 0
  ) {
    return { sku: params.externalSku.trim(), skuGenerated: false };
  }

  return {
    sku: `ALLEGRO-OFFER-${params.externalOfferId}`,
    skuGenerated: true,
  };
}

/**
 * Pass 1: Persists a single imported marketplace offer into catalog/listings
 * and stages it in `import_run_offers` without initializing physical stock.
 */
export async function persistImportedOfferInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    integrationId: string;
    importRunId: string;
    skuMappingPolicy: SkuMappingPolicy;
    offer: ImportedOfferInput;
  },
): Promise<PersistOfferOutcome> {
  const { accountId, integrationId, importRunId, skuMappingPolicy, offer } =
    params;

  const [alreadyStaged] = await tx
    .select({
      variantId: importRunOffers.variantId,
      listingId: importRunOffers.listingId,
    })
    .from(importRunOffers)
    .where(
      and(
        eq(importRunOffers.importRunId, importRunId),
        eq(importRunOffers.externalOfferId, offer.externalOfferId),
      ),
    )
    .limit(1);

  if (alreadyStaged) {
    return {
      outcome: "SKIPPED_EXISTING_LISTING",
      variantId: alreadyStaged.variantId,
      listingId: alreadyStaged.listingId,
    };
  }

  const now = new Date();
  const [existingListing] = await tx
    .select()
    .from(productListings)
    .where(
      and(
        eq(productListings.integrationId, integrationId),
        eq(productListings.externalOfferId, offer.externalOfferId),
      ),
    )
    .limit(1);

  if (existingListing) {
    if (existingListing.externalSku !== offer.externalSku) {
      await tx
        .update(productListings)
        .set({
          externalSku: offer.externalSku,
          updatedAt: now,
        })
        .where(eq(productListings.id, existingListing.id));
    }

    await tx
      .insert(importRunOffers)
      .values({
        accountId,
        importRunId,
        integrationId,
        externalOfferId: offer.externalOfferId,
        externalSku: offer.externalSku,
        variantId: existingListing.variantId,
        listingId: existingListing.id,
        stockAvailable: offer.stock,
        wasNewVariant: false,
        wasNewListing: false,
      })
      .onConflictDoNothing();

    return {
      outcome: "SKIPPED_EXISTING_LISTING",
      variantId: existingListing.variantId,
      listingId: existingListing.id,
    };
  }

  const { sku, skuGenerated } = resolveImportVariantSku({
    externalOfferId: offer.externalOfferId,
    externalSku: offer.externalSku,
    skuMappingPolicy,
  });

  const [existingVariant] = await tx
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        eq(productVariants.sku, sku),
        isNull(productVariants.deletedAt),
      ),
    )
    .limit(1);

  let variantId: string;
  let wasNewVariant = false;

  if (existingVariant) {
    variantId = existingVariant.id;
  } else {
    const defaultWh = await ensureDefaultWarehouseInTx(tx, accountId);

    const [createdProduct] = await tx
      .insert(products)
      .values({
        accountId,
        name: offer.name,
        status: ProductStatus.ACTIVE,
        metadata: {
          importedFromIntegrationId: integrationId,
          importedExternalOfferId: offer.externalOfferId,
        },
        updatedAt: now,
      })
      .returning({ id: products.id });

    if (!createdProduct) {
      throw new Error("Failed to insert imported product.");
    }

    const [createdVariant] = await tx
      .insert(productVariants)
      .values({
        accountId,
        productId: createdProduct.id,
        sku,
        ean: offer.ean,
        name: offer.name,
        priceGross: offer.priceGross,
        currency: offer.currency,
        vatRate: offer.vatRate,
        attributes: {
          skuGenerated,
          ...(offer.externalSku ? { externalSku: offer.externalSku } : {}),
        },
        updatedAt: now,
      })
      .returning({ id: productVariants.id });

    if (!createdVariant) {
      throw new Error("Failed to insert imported product variant.");
    }

    variantId = createdVariant.id;
    wasNewVariant = true;

    await tx
      .insert(variantInventoryRevisions)
      .values({
        accountId,
        variantId,
        revision: 0,
      })
      .onConflictDoNothing();

    await tx
      .insert(inventoryLevels)
      .values({
        accountId,
        warehouseId: defaultWh.id,
        variantId,
        onHand: 0,
        reserved: 0,
        safetyStock: 0,
        stockVersion: 0,
      })
      .onConflictDoNothing();
  }

  const [createdListing] = await tx
    .insert(productListings)
    .values({
      accountId,
      variantId,
      integrationId,
      externalOfferId: offer.externalOfferId,
      externalSku: offer.externalSku,
      syncStockEnabled: true,
      requestedVersion: 0,
      lastSyncedVersion: -1,
      lastSyncedStock: null,
      updatedAt: now,
    })
    .returning({ id: productListings.id });

  if (!createdListing) {
    throw new Error("Failed to insert imported product listing.");
  }

  await tx
    .insert(importRunOffers)
    .values({
      accountId,
      importRunId,
      integrationId,
      externalOfferId: offer.externalOfferId,
      externalSku: offer.externalSku,
      variantId,
      listingId: createdListing.id,
      stockAvailable: offer.stock,
      wasNewVariant,
      wasNewListing: true,
    })
    .onConflictDoNothing();

  return {
    outcome: wasNewVariant
      ? "CREATED_PRODUCT_AND_LISTING"
      : "LINKED_EXISTING_VARIANT",
    variantId,
    listingId: createdListing.id,
  };
}

/**
 * Pass 2: Groups all staged `import_run_offers` by `variantId`, detects
 * multi-offer SKU stock conflicts before writing any initial stock, initializes
 * single-offer new variants when permitted, and preserves existing
 * `lastSyncedVersion` synchronization history.
 */
export async function reconcileImportRunStock(
  db: DbClient,
  params: {
    accountId: string;
    importRunId: string;
    importInitialStock: boolean;
  },
): Promise<{ conflicts: ImportRunConflict[] }> {
  const { accountId, importRunId, importInitialStock } = params;

  const staged = await db
    .select()
    .from(importRunOffers)
    .where(eq(importRunOffers.importRunId, importRunId));

  const byVariant = new Map<
    string,
    Array<typeof importRunOffers.$inferSelect>
  >();
  for (const row of staged) {
    const group = byVariant.get(row.variantId) ?? [];
    group.push(row);
    byVariant.set(row.variantId, group);
  }

  const conflicts: ImportRunConflict[] = [];

  for (const [variantId, group] of byVariant.entries()) {
    await db.transaction(async (tx) => {
      const [variant] = await tx
        .select({ sku: productVariants.sku })
        .from(productVariants)
        .where(eq(productVariants.id, variantId))
        .limit(1);

      const sku = variant?.sku ?? variantId;

      if (group.length > 1) {
        const distinctStocks = new Set(group.map((g) => g.stockAvailable));
        if (importInitialStock || distinctStocks.size > 1) {
          conflicts.push({
            type: "STOCK_CONFLICT",
            variantId,
            sku,
            message: `Multiple Allegro offers (${group.map((g) => g.externalOfferId).join(", ")}) map to SKU '${sku}'; initial stock was not applied automatically.`,
            details: {
              offers: group.map((g) => ({
                externalOfferId: g.externalOfferId,
                stockAvailable: g.stockAvailable,
              })),
            },
          });
        }
        return;
      }

      const single = group[0];
      if (!single) {
        return;
      }

      const defaultWh = await ensureDefaultWarehouseInTx(tx, accountId);

      if (
        importInitialStock &&
        single.wasNewVariant &&
        single.stockAvailable > 0
      ) {
        await applyStockAdjustmentInTx(tx, {
          accountId,
          actorId: "import-offers",
          actorType: "WORKFLOW",
          idempotencyKey: `import-run:${importRunId}:${variantId}`,
          referenceType: InventoryReferenceType.IMPORT,
          referenceId: importRunId,
          skipOutboxSync: true,
          input: {
            mode: "DELTA",
            warehouseId: defaultWh.id,
            variantId,
            movementType: InventoryMovementType.RECEIPT,
            delta: single.stockAvailable,
            reason: `Initial stock imported from Allegro offer ${single.externalOfferId}`,
          },
        });
      }

      const [revRow] = await tx
        .select({ revision: variantInventoryRevisions.revision })
        .from(variantInventoryRevisions)
        .where(
          and(
            eq(variantInventoryRevisions.accountId, accountId),
            eq(variantInventoryRevisions.variantId, variantId),
          ),
        )
        .limit(1);
      const currentRevision = revRow?.revision ?? 0;

      const levels = await tx
        .select({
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
            eq(inventoryLevels.variantId, variantId),
            eq(warehouses.isActive, true),
            isNull(warehouses.deletedAt),
          ),
        );

      const currentSellable = levels.reduce(
        (sum, lvl) =>
          sum + computeSellableStock(lvl.onHand, lvl.reserved, lvl.safetyStock),
        0,
      );

      if (currentSellable === single.stockAvailable) {
        if (single.wasNewListing) {
          await tx
            .update(productListings)
            .set({
              requestedVersion: currentRevision,
              lastSyncedVersion: currentRevision,
              lastSyncedStock: single.stockAvailable,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(productListings.id, single.listingId));
        }
      } else {
        // Never reset existing listing's lastSyncedVersion/lastSyncedStock;
        // for new listings they remain at -1 / null until explicitly synced.
        conflicts.push({
          type: "STOCK_DISCREPANCY",
          externalOfferId: single.externalOfferId,
          variantId,
          sku,
          message: `OpenBase sellable (${currentSellable}) differs from Allegro available (${single.stockAvailable}) for SKU '${sku}'.`,
          details: {
            openbaseSellable: currentSellable,
            allegroAvailable: single.stockAvailable,
          },
        });
      }
    });
  }

  return { conflicts };
}
