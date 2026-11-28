import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";
import {
  ProductStatus,
  type AutoPairConflict,
  type AutoPairMarketplaceOffersRequest,
  type AutoPairMarketplaceOffersResponse,
  type BulkUnpairMarketplaceOffersResponse,
  type BulkUnpairOfferResult,
} from "@openbase/contracts";
import { integrations } from "../schema/integrations";
import {
  inventoryLevels,
  variantInventoryRevisions,
} from "../schema/inventory";
import { marketplaceOffers } from "../schema/marketplace-offers";
import { productListings } from "../schema/product-listings";
import { products, productVariants } from "../schema/products";
import {
  enqueueListingInventorySyncsForVariantInTx,
  ensureDefaultWarehouseInTx,
  type DbExecutor,
} from "./domain";

export type PairingDomainErrorCode =
  | "OFFER_NOT_FOUND"
  | "VARIANT_NOT_FOUND"
  | "LISTING_NOT_FOUND"
  | "INTEGRATION_NOT_ACTIVE";

export class PairingDomainError extends Error {
  readonly code: PairingDomainErrorCode;

  constructor(code: PairingDomainErrorCode, message: string) {
    super(message);
    this.name = "PairingDomainError";
    this.code = code;
  }
}

/**
 * Manually links a `marketplace_offers` row to an existing `product_variants`
 * row via `product_listings`. Never modifies `onHand`, `reserved`, or
 * `safetyStock`. Enqueues outbound stock sync when `syncStockEnabled` is true.
 */
export async function pairMarketplaceOfferInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    offerId: string;
    variantId: string;
    syncStockEnabled: boolean;
  },
): Promise<{ listingId: string }> {
  const { accountId, offerId, variantId, syncStockEnabled } = params;

  const [offer] = await tx
    .select()
    .from(marketplaceOffers)
    .where(
      and(
        eq(marketplaceOffers.accountId, accountId),
        eq(marketplaceOffers.id, offerId),
      ),
    )
    .limit(1);

  if (!offer) {
    throw new PairingDomainError(
      "OFFER_NOT_FOUND",
      `Marketplace offer '${offerId}' not found.`,
    );
  }

  const [variant] = await tx
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        eq(productVariants.id, variantId),
        isNull(productVariants.deletedAt),
      ),
    )
    .limit(1);

  if (!variant) {
    throw new PairingDomainError(
      "VARIANT_NOT_FOUND",
      `Product variant '${variantId}' not found.`,
    );
  }

  const [integration] = await tx
    .select({ status: integrations.status, type: integrations.type })
    .from(integrations)
    .where(
      and(
        eq(integrations.accountId, accountId),
        eq(integrations.id, offer.integrationId),
      ),
    )
    .limit(1);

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

  const [existingListing] = await tx
    .select()
    .from(productListings)
    .where(
      and(
        eq(productListings.accountId, accountId),
        eq(productListings.integrationId, offer.integrationId),
        eq(productListings.externalOfferId, offer.externalOfferId),
      ),
    )
    .limit(1);

  const now = new Date();
  let listingId: string;

  if (existingListing) {
    await tx
      .update(productListings)
      .set({
        variantId,
        externalSku: offer.externalSku,
        syncStockEnabled,
        requestedVersion: syncStockEnabled ? currentRevision : 0,
        lastSyncedVersion: -1,
        lastSyncedStock: null,
        updatedAt: now,
      })
      .where(eq(productListings.id, existingListing.id));
    listingId = existingListing.id;
  } else {
    const [created] = await tx
      .insert(productListings)
      .values({
        accountId,
        variantId,
        integrationId: offer.integrationId,
        externalOfferId: offer.externalOfferId,
        externalSku: offer.externalSku,
        syncStockEnabled,
        requestedVersion: syncStockEnabled ? currentRevision : 0,
        lastSyncedVersion: -1,
        lastSyncedStock: null,
        updatedAt: now,
      })
      .returning({ id: productListings.id });

    if (!created) {
      throw new Error("Failed to create product listing.");
    }
    listingId = created.id;
  }

  if (
    syncStockEnabled &&
    integration?.type === "MARKETPLACE" &&
    integration.status === "ACTIVE"
  ) {
    await enqueueListingInventorySyncsForVariantInTx(
      tx,
      accountId,
      variantId,
      currentRevision,
    );
  }

  return { listingId };
}

export async function unpairMarketplaceOfferInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    offerId: string;
  },
): Promise<void> {
  const [offer] = await tx
    .select()
    .from(marketplaceOffers)
    .where(
      and(
        eq(marketplaceOffers.accountId, params.accountId),
        eq(marketplaceOffers.id, params.offerId),
      ),
    )
    .limit(1);

  if (!offer) {
    throw new PairingDomainError(
      "OFFER_NOT_FOUND",
      `Marketplace offer '${params.offerId}' not found.`,
    );
  }

  const deleted = await tx
    .delete(productListings)
    .where(
      and(
        eq(productListings.accountId, params.accountId),
        eq(productListings.integrationId, offer.integrationId),
        eq(productListings.externalOfferId, offer.externalOfferId),
      ),
    )
    .returning({ id: productListings.id });

  if (deleted.length === 0) {
    throw new PairingDomainError(
      "LISTING_NOT_FOUND",
      `Offer '${params.offerId}' is not currently linked to any product variant.`,
    );
  }
}

/**
 * BaseLinker-style deterministic auto-pairing:
 * - Never overwrites existing `product_listings`.
 * - Exact 1:1 SKU match (`externalSku === variant.sku`) when `matchBySku` is true.
 * - Exact 1:1 EAN match (`offer.ean === variant.ean`) when `matchByEan` is true.
 * - Skips and reports conflicts when multiple variants match.
 * - Optionally creates products (with 0 stock, never mutating `onHand`) for unmatched offers.
 */
export async function autoPairMarketplaceOffersInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    input: AutoPairMarketplaceOffersRequest;
  },
): Promise<AutoPairMarketplaceOffersResponse> {
  const { accountId, input } = params;
  const matchBySku = input.matchBySku ?? true;
  const matchByEan = input.matchByEan ?? true;
  const createMissingProducts = input.createMissingProducts ?? false;
  const syncStockEnabled = input.syncStockEnabled ?? true;

  const offerConditions: SQL[] = [eq(marketplaceOffers.accountId, accountId)];
  if (input.integrationId) {
    offerConditions.push(
      eq(marketplaceOffers.integrationId, input.integrationId),
    );
  }
  if (input.offerIds && input.offerIds.length > 0) {
    offerConditions.push(inArray(marketplaceOffers.id, input.offerIds));
  }

  const offers = await tx
    .select()
    .from(marketplaceOffers)
    .where(and(...offerConditions));

  let pairedBySku = 0;
  let pairedByEan = 0;
  let createdProducts = 0;
  let skippedAlreadyLinked = 0;
  let unmatchedCount = 0;
  const conflicts: AutoPairConflict[] = [];
  const variantsToSync = new Set<string>();
  const now = new Date();

  for (const offer of offers) {
    const [existingListing] = await tx
      .select({ id: productListings.id })
      .from(productListings)
      .where(
        and(
          eq(productListings.accountId, accountId),
          eq(productListings.integrationId, offer.integrationId),
          eq(productListings.externalOfferId, offer.externalOfferId),
        ),
      )
      .limit(1);

    if (existingListing) {
      skippedAlreadyLinked += 1;
      continue;
    }

    let matchedVariantId: string | null = null;
    let matchSource: "SKU" | "EAN" | null = null;
    let hasConflict = false;

    if (
      matchBySku &&
      offer.externalSku &&
      offer.externalSku.trim().length > 0
    ) {
      const skuMatches = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.accountId, accountId),
            eq(productVariants.sku, offer.externalSku.trim()),
            isNull(productVariants.deletedAt),
          ),
        )
        .limit(2);

      if (skuMatches.length === 1 && skuMatches[0]) {
        matchedVariantId = skuMatches[0].id;
        matchSource = "SKU";
      } else if (skuMatches.length > 1) {
        hasConflict = true;
        conflicts.push({
          offerId: offer.id,
          externalOfferId: offer.externalOfferId,
          offerName: offer.name,
          reason: `Multiple variants match SKU '${offer.externalSku}'.`,
        });
      }
    }

    if (!matchedVariantId && !hasConflict && matchByEan && offer.ean) {
      const eanMatches = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.accountId, accountId),
            eq(productVariants.ean, offer.ean),
            isNull(productVariants.deletedAt),
          ),
        )
        .limit(2);

      if (eanMatches.length === 1 && eanMatches[0]) {
        matchedVariantId = eanMatches[0].id;
        matchSource = "EAN";
      } else if (eanMatches.length > 1) {
        hasConflict = true;
        conflicts.push({
          offerId: offer.id,
          externalOfferId: offer.externalOfferId,
          offerName: offer.name,
          reason: `Multiple variants match EAN '${offer.ean}'.`,
        });
      }
    }

    if (hasConflict) {
      continue;
    }

    if (matchedVariantId) {
      await pairMarketplaceOfferInTx(tx, {
        accountId,
        offerId: offer.id,
        variantId: matchedVariantId,
        syncStockEnabled,
      });
      if (matchSource === "SKU") pairedBySku += 1;
      if (matchSource === "EAN") pairedByEan += 1;
      if (syncStockEnabled) variantsToSync.add(matchedVariantId);
      continue;
    }

    if (!createMissingProducts) {
      unmatchedCount += 1;
      continue;
    }

    const defaultWh = await ensureDefaultWarehouseInTx(tx, accountId);
    const [createdProduct] = await tx
      .insert(products)
      .values({
        accountId,
        name: offer.name,
        status: ProductStatus.ACTIVE,
        metadata: {
          createdFromOfferId: offer.externalOfferId,
          integrationId: offer.integrationId,
        },
        updatedAt: now,
      })
      .returning({ id: products.id });

    if (!createdProduct) {
      continue;
    }

    const generatedSku = `ALLEGRO-OFFER-${offer.externalOfferId}`;
    const [createdVariant] = await tx
      .insert(productVariants)
      .values({
        accountId,
        productId: createdProduct.id,
        sku: generatedSku,
        ean: offer.ean,
        name: offer.name,
        priceGross: offer.priceGross,
        currency: offer.currency,
        vatRate: null,
        attributes: {
          skuGenerated: true,
          ...(offer.externalSku ? { externalSku: offer.externalSku } : {}),
        },
        updatedAt: now,
      })
      .returning({ id: productVariants.id });

    if (!createdVariant) {
      continue;
    }

    await tx
      .insert(variantInventoryRevisions)
      .values({
        accountId,
        variantId: createdVariant.id,
        revision: 0,
      })
      .onConflictDoNothing();

    await tx
      .insert(inventoryLevels)
      .values({
        accountId,
        warehouseId: defaultWh.id,
        variantId: createdVariant.id,
        onHand: 0,
        reserved: 0,
        safetyStock: 0,
        stockVersion: 0,
      })
      .onConflictDoNothing();

    await tx.insert(productListings).values({
      accountId,
      variantId: createdVariant.id,
      integrationId: offer.integrationId,
      externalOfferId: offer.externalOfferId,
      externalSku: offer.externalSku,
      syncStockEnabled,
      requestedVersion: 0,
      lastSyncedVersion: -1,
      lastSyncedStock: null,
      updatedAt: now,
    });

    createdProducts += 1;
  }

  return {
    evaluatedCount: offers.length,
    pairedBySku,
    pairedByEan,
    createdProducts,
    skippedAlreadyLinked,
    unmatchedCount,
    conflictCount: conflicts.length,
    conflicts,
  };
}

/**
 * Unlinks a specific set of marketplace offers in a single transaction,
 * reporting per-offer outcomes so callers get deterministic feedback without
 * failing the batch if some selected offers were already unlinked.
 */
export async function bulkUnpairMarketplaceOffersInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    offerIds: readonly string[];
  },
): Promise<BulkUnpairMarketplaceOffersResponse> {
  const { accountId, offerIds } = params;
  if (offerIds.length === 0) {
    return { unpairedCount: 0, skippedCount: 0, results: [] };
  }

  const foundOffers = await tx
    .select({
      id: marketplaceOffers.id,
      integrationId: marketplaceOffers.integrationId,
      externalOfferId: marketplaceOffers.externalOfferId,
    })
    .from(marketplaceOffers)
    .where(
      and(
        eq(marketplaceOffers.accountId, accountId),
        inArray(marketplaceOffers.id, [...offerIds]),
      ),
    );

  const offerMap = new Map(foundOffers.map((row) => [row.id, row]));
  const results: BulkUnpairOfferResult[] = [];
  let unpairedCount = 0;
  let skippedCount = 0;

  for (const offerId of offerIds) {
    const offer = offerMap.get(offerId);
    if (!offer) {
      skippedCount += 1;
      results.push({ offerId, status: "NOT_FOUND" });
      continue;
    }

    const deleted = await tx
      .delete(productListings)
      .where(
        and(
          eq(productListings.accountId, accountId),
          eq(productListings.integrationId, offer.integrationId),
          eq(productListings.externalOfferId, offer.externalOfferId),
        ),
      )
      .returning({ id: productListings.id });

    if (deleted.length > 0) {
      unpairedCount += 1;
      results.push({ offerId, status: "UNPAIRED" });
    } else {
      skippedCount += 1;
      results.push({ offerId, status: "NOT_LINKED" });
    }
  }

  return {
    unpairedCount,
    skippedCount,
    results,
  };
}
