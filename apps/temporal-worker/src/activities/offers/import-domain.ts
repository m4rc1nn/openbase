import {
  and,
  applyStockAdjustmentInTx,
  eq,
  importRunOffers,
  inArray,
  inventoryLevels,
  isNull,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";
import {
  computeSellableStock,
  InventoryMovementType,
  InventoryReferenceType,
  ProductStatus,
  SkuMappingPolicy,
  type ImportRunConflict,
} from "@openbase/contracts";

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
  provider?: string;
}): { sku: string; skuGenerated: boolean } {
  if (
    params.skuMappingPolicy === SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU &&
    params.externalSku &&
    params.externalSku.trim().length > 0
  ) {
    return { sku: params.externalSku.trim(), skuGenerated: false };
  }

  const prefix = params.provider?.trim().toUpperCase() || "ALLEGRO";
  return {
    sku: `${prefix}-OFFER-${params.externalOfferId}`,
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
    provider?: string;
    skuMappingPolicy: SkuMappingPolicy;
    offer: ImportedOfferInput;
  },
): Promise<PersistOfferOutcome> {
  const {
    accountId,
    integrationId,
    importRunId,
    provider,
    skuMappingPolicy,
    offer,
  } = params;

  const [alreadyStaged] = await tx
    .select({
      variantId: importRunOffers.variantId,
      listingId: importRunOffers.listingId,
    })
    .from(importRunOffers)
    .where(
      and(
        eq(importRunOffers.accountId, accountId),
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
        eq(productListings.accountId, accountId),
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
    provider,
  });

  const lookupSkus = skuGenerated
    ? Array.from(new Set([sku, `MARKETPLACE-OFFER-${offer.externalOfferId}`]))
    : [sku];

  const [existingVariant] = await tx
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        inArray(productVariants.sku, lookupSkus),
        isNull(productVariants.deletedAt),
      ),
    )
    .limit(1);

  let variantId: string;
  let wasNewVariant = false;

  if (existingVariant) {
    variantId = existingVariant.id;
  } else {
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
        skuGenerated,
        externalSku: offer.externalSku ?? null,
        ean: offer.ean,
        name: offer.name,
        priceGross: offer.priceGross,
        currency: offer.currency,
        vatRate: offer.vatRate,
        attributes: {},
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
        variantId,
        onHand: 0,
        reserved: 0,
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

function formatMarketplaceLabel(
  providerDisplayName?: string,
  provider?: string,
): string {
  const display = providerDisplayName?.trim();
  if (display) {
    return display.replace(/\s+Marketplace$/i, "").trim() || display;
  }
  const rawProvider = provider?.trim();
  if (rawProvider) {
    return rawProvider;
  }
  return "Allegro";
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
    provider?: string;
    providerDisplayName?: string;
  },
): Promise<{ conflicts: ImportRunConflict[] }> {
  const {
    accountId,
    importRunId,
    importInitialStock,
    provider,
    providerDisplayName,
  } = params;
  const providerLabel = formatMarketplaceLabel(providerDisplayName, provider);

  const staged = await db
    .select()
    .from(importRunOffers)
    .where(
      and(
        eq(importRunOffers.accountId, accountId),
        eq(importRunOffers.importRunId, importRunId),
      ),
    );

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
        .where(
          and(
            eq(productVariants.accountId, accountId),
            eq(productVariants.id, variantId),
          ),
        )
        .limit(1);

      const sku = variant?.sku ?? variantId;

      if (group.length > 1) {
        const distinctStocks = new Set(group.map((g) => g.stockAvailable));
        if (importInitialStock || distinctStocks.size > 1) {
          conflicts.push({
            type: "STOCK_CONFLICT",
            variantId,
            sku,
            message: `Multiple ${providerLabel} offers (${group.map((g) => g.externalOfferId).join(", ")}) map to SKU '${sku}'; initial stock was not applied automatically.`,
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
            variantId,
            movementType: InventoryMovementType.RECEIPT,
            delta: single.stockAvailable,
            reason: `Initial stock imported from ${providerLabel} offer ${single.externalOfferId}`,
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
        })
        .from(inventoryLevels)
        .where(
          and(
            eq(inventoryLevels.accountId, accountId),
            eq(inventoryLevels.variantId, variantId),
          ),
        );

      const currentSellable = levels.reduce(
        (sum, lvl) => sum + computeSellableStock(lvl.onHand, lvl.reserved),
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
            .where(
              and(
                eq(productListings.accountId, accountId),
                eq(productListings.id, single.listingId),
              ),
            );
        }
      } else {
        // Never reset existing listing's lastSyncedVersion/lastSyncedStock;
        // for new listings they remain at -1 / null until explicitly synced.
        conflicts.push({
          type: "STOCK_DISCREPANCY",
          externalOfferId: single.externalOfferId,
          variantId,
          sku,
          message: `OpenBase sellable (${currentSellable}) differs from ${providerLabel} available (${single.stockAvailable}) for SKU '${sku}'.`,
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
