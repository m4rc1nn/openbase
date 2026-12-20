import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import {
  ProductStatus,
  type AutoPairConflict,
  type AutoPairMarketplaceOffersRequest,
  type AutoPairMarketplaceOffersResponse,
  type BulkPairMarketplaceOffersResponse,
  type BulkPairOfferResult,
  type BulkUnpairMarketplaceOffersResponse,
  type BulkUnpairOfferResult,
} from "@openbase/contracts";
import {
  createInventoryLotInTx,
  enqueueListingInventorySyncsForVariantInTx,
  generateUuidV7,
  integrations,
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
  isPgUniqueViolation,
  marketplaceOffers,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";

export type PairingDomainErrorCode =
  | "OFFER_NOT_FOUND"
  | "OFFER_ARCHIVED"
  | "VARIANT_NOT_FOUND"
  | "LISTING_NOT_FOUND"
  | "INTEGRATION_NOT_ACTIVE"
  | "IDEMPOTENCY_KEY_REQUIRED"
  | "WAREHOUSE_NOT_FOUND"
  | "STOCK_ALREADY_EXISTS"
  | "STOCK_HISTORY_EXISTS";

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
    initializeLocalStock?: boolean;
    idempotencyKey?: string;
    actorId?: string;
    actorType?: string;
  },
): Promise<{ listingId: string }> {
  const {
    accountId,
    offerId,
    variantId,
    syncStockEnabled,
    initializeLocalStock = false,
    idempotencyKey,
    actorId = "system",
    actorType = "SYSTEM",
  } = params;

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

  if (offer.publicationStatus === "ARCHIVED") {
    throw new PairingDomainError(
      "OFFER_ARCHIVED",
      "Archived marketplace offers cannot be paired.",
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

  let effectiveRevision = currentRevision;

  if (initializeLocalStock) {
    const trimmedKey = idempotencyKey?.trim();
    if (!trimmedKey) {
      throw new PairingDomainError(
        "IDEMPOTENCY_KEY_REQUIRED",
        "An idempotency key is required when initializing local stock.",
      );
    }

    const [replayedMovement] = await tx
      .select({ id: inventoryMovements.id })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.accountId, accountId),
          eq(inventoryMovements.variantId, variantId),
          eq(inventoryMovements.idempotencyKey, trimmedKey),
        ),
      )
      .limit(1);

    if (!replayedMovement && offer.availableStock > 0) {
      const [existingLevel] = await tx
        .select()
        .from(inventoryLevels)
        .where(
          and(
            eq(inventoryLevels.accountId, accountId),
            eq(inventoryLevels.variantId, variantId),
          ),
        )
        .limit(1);

      if (
        existingLevel &&
        (existingLevel.onHand !== 0 || existingLevel.reserved !== 0)
      ) {
        throw new PairingDomainError(
          "STOCK_ALREADY_EXISTS",
          "Cannot initialize local stock: non-zero stock already exists.",
        );
      }

      const [priorMovement] = await tx
        .select({ id: inventoryMovements.id })
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.accountId, accountId),
            eq(inventoryMovements.variantId, variantId),
          ),
        )
        .limit(1);

      if (priorMovement) {
        throw new PairingDomainError(
          "STOCK_HISTORY_EXISTS",
          "Cannot initialize local stock: prior stock movements already exist.",
        );
      }

      const [priorReservation] = await tx
        .select({ id: inventoryReservations.id })
        .from(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.accountId, accountId),
            eq(inventoryReservations.variantId, variantId),
          ),
        )
        .limit(1);

      if (priorReservation) {
        throw new PairingDomainError(
          "STOCK_HISTORY_EXISTS",
          "Cannot initialize local stock: stock reservations already exist.",
        );
      }

      const [revResult] = await tx
        .insert(variantInventoryRevisions)
        .values({
          accountId,
          variantId,
          revision: 1,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            variantInventoryRevisions.accountId,
            variantInventoryRevisions.variantId,
          ],
          set: {
            revision: sql`${variantInventoryRevisions.revision} + 1`,
            updatedAt: now,
          },
        })
        .returning({ revision: variantInventoryRevisions.revision });

      effectiveRevision = revResult?.revision ?? currentRevision + 1;

      const nextStockVersion = (existingLevel?.stockVersion ?? 0) + 1;
      await tx
        .insert(inventoryLevels)
        .values({
          accountId,
          variantId,
          onHand: offer.availableStock,
          reserved: 0,
          stockVersion: nextStockVersion,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [inventoryLevels.accountId, inventoryLevels.variantId],
          set: {
            onHand: offer.availableStock,
            stockVersion: nextStockVersion,
            updatedAt: now,
          },
        });

      const [openingMovement] = await tx
        .insert(inventoryMovements)
        .values({
          accountId,
          variantId,
          type: "OPENING_BALANCE",
          deltaOnHand: offer.availableStock,
          deltaReserved: 0,
          resultingOnHand: offer.availableStock,
          resultingReserved: 0,
          resultingStockVersion: nextStockVersion,
          resultingAggregateRevision: effectiveRevision,
          expiresAt: null,
          reason: `Opening balance initialized from marketplace offer ${offer.externalOfferId}`,
          referenceType: "MANUAL",
          referenceId: offer.id,
          idempotencyKey: trimmedKey,
          actorId,
          actorType,
        })
        .returning({
          id: inventoryMovements.id,
          createdAt: inventoryMovements.createdAt,
        });

      await createInventoryLotInTx(tx, {
        accountId,
        variantId,
        sourceMovementId: openingMovement?.id ?? null,
        receivedAt: openingMovement?.createdAt ?? now,
        expiresAt: null,
        quantity: offer.availableStock,
        now,
      });
    }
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
      effectiveRevision,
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
async function resolveUniqueAutoPairSkuInTx(
  tx: DbExecutor,
  accountId: string,
  externalOfferId: string,
  externalSku: string | null,
): Promise<{ sku: string; skuGenerated: boolean }> {
  const trimmedExternalSku = externalSku?.trim();
  const candidates: Array<{ sku: string; skuGenerated: boolean }> = [];

  if (trimmedExternalSku && trimmedExternalSku.length > 0) {
    candidates.push({ sku: trimmedExternalSku, skuGenerated: false });
  }

  const baseGeneratedSku = `ALLEGRO-OFFER-${externalOfferId}`;
  candidates.push({ sku: baseGeneratedSku, skuGenerated: true });
  for (let suffix = 2; suffix <= 10; suffix += 1) {
    candidates.push({
      sku: `${baseGeneratedSku}-${suffix}`,
      skuGenerated: true,
    });
  }

  for (const candidate of candidates) {
    const [existing] = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, accountId),
          eq(productVariants.sku, candidate.sku),
          isNull(productVariants.deletedAt),
        ),
      )
      .limit(1);

    if (!existing) {
      return candidate;
    }
  }

  return {
    sku: `${baseGeneratedSku}-${generateUuidV7().slice(0, 8)}`,
    skuGenerated: true,
  };
}

export async function autoPairMarketplaceOffersInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    input: AutoPairMarketplaceOffersRequest;
    actorId?: string;
    actorType?: "USER" | "SYSTEM";
  },
): Promise<AutoPairMarketplaceOffersResponse> {
  const { accountId, input } = params;
  const actorId = params.actorId ?? "auto-pair";
  const actorType = params.actorType ?? "SYSTEM";
  const matchBySku = input.matchBySku ?? true;
  const matchByEan = input.matchByEan ?? true;
  const createMissingProducts = input.createMissingProducts ?? false;
  const initializeLocalStock = input.initializeLocalStock ?? true;
  const syncStockEnabled = input.syncStockEnabled ?? true;

  const offerConditions: SQL[] = [
    eq(marketplaceOffers.accountId, accountId),
    ne(marketplaceOffers.publicationStatus, "ARCHIVED"),
  ];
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

    const [createdProduct] = await tx
      .insert(products)
      .values({
        accountId,
        name: offer.name,
        imageUrl: offer.imageUrl ?? null,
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

    const { sku: resolvedSku, skuGenerated } =
      await resolveUniqueAutoPairSkuInTx(
        tx,
        accountId,
        offer.externalOfferId,
        offer.externalSku,
      );
    const [createdVariant] = await tx
      .insert(productVariants)
      .values({
        accountId,
        productId: createdProduct.id,
        sku: resolvedSku,
        ean: offer.ean,
        name: offer.name,
        imageUrl: offer.imageUrl ?? null,
        priceGross: offer.priceGross,
        currency: offer.currency,
        vatRate: null,
        attributes: {
          skuGenerated,
          ...(offer.externalSku ? { externalSku: offer.externalSku } : {}),
        },
        updatedAt: now,
      })
      .returning({ id: productVariants.id });

    if (!createdVariant) {
      continue;
    }

    const shouldInitStock = initializeLocalStock && offer.availableStock > 0;
    const initialRevision = shouldInitStock ? 1 : 0;
    const initialStock = shouldInitStock ? offer.availableStock : 0;

    await tx
      .insert(variantInventoryRevisions)
      .values({
        accountId,
        variantId: createdVariant.id,
        revision: initialRevision,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await tx
      .insert(inventoryLevels)
      .values({
        accountId,
        variantId: createdVariant.id,
        onHand: initialStock,
        reserved: 0,
        safetyStock: 0,
        stockVersion: initialRevision,
        updatedAt: now,
      })
      .onConflictDoNothing();

    if (shouldInitStock) {
      const [openingMovement] = await tx
        .insert(inventoryMovements)
        .values({
          accountId,
          variantId: createdVariant.id,
          type: "OPENING_BALANCE",
          deltaOnHand: initialStock,
          deltaReserved: 0,
          resultingOnHand: initialStock,
          resultingReserved: 0,
          resultingStockVersion: initialRevision,
          resultingAggregateRevision: initialRevision,
          expiresAt: null,
          reason: `Opening balance initialized from marketplace offer ${offer.externalOfferId}`,
          referenceType: "MANUAL",
          referenceId: offer.id,
          idempotencyKey: `auto-pair:${offer.id}:${createdVariant.id}`,
          actorId,
          actorType,
        })
        .returning({
          id: inventoryMovements.id,
          createdAt: inventoryMovements.createdAt,
        });

      await createInventoryLotInTx(tx, {
        accountId,
        variantId: createdVariant.id,
        sourceMovementId: openingMovement?.id ?? null,
        receivedAt: openingMovement?.createdAt ?? now,
        expiresAt: null,
        quantity: initialStock,
        now,
      });
    }

    await tx.insert(productListings).values({
      accountId,
      variantId: createdVariant.id,
      integrationId: offer.integrationId,
      externalOfferId: offer.externalOfferId,
      externalSku: offer.externalSku,
      syncStockEnabled,
      requestedVersion: initialRevision,
      lastSyncedVersion: shouldInitStock ? initialRevision : -1,
      lastSyncedStock: shouldInitStock ? initialStock : null,
      lastSyncedAt: shouldInitStock ? now : null,
      updatedAt: now,
    });

    createdProducts += 1;
  }

  for (const variantId of variantsToSync) {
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

    await enqueueListingInventorySyncsForVariantInTx(
      tx,
      accountId,
      variantId,
      revRow?.revision ?? 0,
    );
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

/**
 * Pairs multiple marketplace offers to a single catalog variant with partial-success
 * semantics, savepoint isolation per offer, strict no-reassign conflict reporting,
 * and at-most-once safe OPENING_BALANCE initialization from one explicit source offer.
 */
export async function bulkPairMarketplaceOffers(
  db: DbClient,
  params: {
    accountId: string;
    variantId: string;
    offerIds: readonly string[];
    syncStockEnabled?: boolean;
    initializeLocalStockFromOfferId?: string;
    idempotencyKey: string;
    actorId?: string;
    actorType?: string;
  },
): Promise<BulkPairMarketplaceOffersResponse> {
  const {
    accountId,
    variantId,
    offerIds,
    syncStockEnabled = true,
    initializeLocalStockFromOfferId,
    idempotencyKey,
    actorId = "system",
    actorType = "USER",
  } = params;

  const trimmedKey = idempotencyKey.trim();
  if (!trimmedKey) {
    throw new PairingDomainError(
      "IDEMPOTENCY_KEY_REQUIRED",
      "An idempotency key is required for bulk pairing.",
    );
  }

  if (
    initializeLocalStockFromOfferId &&
    !offerIds.includes(initializeLocalStockFromOfferId)
  ) {
    throw new PairingDomainError(
      "OFFER_NOT_FOUND",
      "The offer selected for stock initialization must be part of the selected offers.",
    );
  }

  if (offerIds.length === 0) {
    return {
      linkedCount: 0,
      alreadyLinkedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      stockInitialized: false,
      results: [],
    };
  }

  return db.transaction(async (tx) => {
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

    const foundOffers = await tx
      .select({
        id: marketplaceOffers.id,
        integrationId: marketplaceOffers.integrationId,
        externalOfferId: marketplaceOffers.externalOfferId,
        externalSku: marketplaceOffers.externalSku,
        availableStock: marketplaceOffers.availableStock,
        publicationStatus: marketplaceOffers.publicationStatus,
      })
      .from(marketplaceOffers)
      .where(
        and(
          eq(marketplaceOffers.accountId, accountId),
          inArray(marketplaceOffers.id, [...offerIds]),
        ),
      );

    const offerMap = new Map(foundOffers.map((row) => [row.id, row]));
    const integrationIds = Array.from(
      new Set(foundOffers.map((row) => row.integrationId)),
    );
    const integrationRows =
      integrationIds.length > 0
        ? await tx
            .select({
              id: integrations.id,
              status: integrations.status,
              type: integrations.type,
            })
            .from(integrations)
            .where(
              and(
                eq(integrations.accountId, accountId),
                inArray(integrations.id, integrationIds),
              ),
            )
        : [];
    const integrationMap = new Map(integrationRows.map((row) => [row.id, row]));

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

    const results: BulkPairOfferResult[] = [];
    let linkedCount = 0;
    let alreadyLinkedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    let shouldEnqueueSync = false;

    const now = new Date();

    for (const offerId of offerIds) {
      const offer = offerMap.get(offerId);
      if (!offer) {
        failedCount += 1;
        results.push({
          offerId,
          status: "failed",
          reason: "Offer not found.",
        });
        continue;
      }

      if (offer.publicationStatus === "ARCHIVED") {
        failedCount += 1;
        results.push({
          offerId,
          status: "failed",
          reason: "Archived marketplace offers cannot be paired.",
        });
        continue;
      }

      const integration = integrationMap.get(offer.integrationId);
      if (!integration || integration.status !== "ACTIVE") {
        failedCount += 1;
        results.push({
          offerId,
          status: "failed",
          reason: "Marketplace integration is not active.",
        });
        continue;
      }

      try {
        const outcome = await tx.transaction(async (subTx) => {
          const [existingListing] = await subTx
            .select({
              id: productListings.id,
              variantId: productListings.variantId,
            })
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
            if (existingListing.variantId === variantId) {
              return {
                status: "already_linked" as const,
                listingId: existingListing.id,
              };
            }
            return {
              status: "conflict" as const,
              reason: "Offer is already linked to another variant.",
            };
          }

          const [created] = await subTx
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

          return {
            status: "linked" as const,
            listingId: created.id,
          };
        });

        if (outcome.status === "linked") {
          linkedCount += 1;
          if (syncStockEnabled && integration.type === "MARKETPLACE") {
            shouldEnqueueSync = true;
          }
          results.push({
            offerId,
            status: "linked",
            listingId: outcome.listingId,
          });
        } else if (outcome.status === "already_linked") {
          alreadyLinkedCount += 1;
          results.push({
            offerId,
            status: "already_linked",
            listingId: outcome.listingId,
          });
        } else {
          conflictCount += 1;
          results.push({
            offerId,
            status: "conflict",
            reason: outcome.reason,
          });
        }
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          const [concurrentListing] = await tx
            .select({
              id: productListings.id,
              variantId: productListings.variantId,
            })
            .from(productListings)
            .where(
              and(
                eq(productListings.accountId, accountId),
                eq(productListings.integrationId, offer.integrationId),
                eq(productListings.externalOfferId, offer.externalOfferId),
              ),
            )
            .limit(1);

          if (concurrentListing?.variantId === variantId) {
            alreadyLinkedCount += 1;
            results.push({
              offerId,
              status: "already_linked",
              listingId: concurrentListing.id,
            });
          } else {
            conflictCount += 1;
            results.push({
              offerId,
              status: "conflict",
              reason: "Offer was concurrently linked to another variant.",
            });
          }
        } else {
          failedCount += 1;
          results.push({
            offerId,
            status: "failed",
            reason: "Could not link offer due to an unexpected error.",
          });
        }
      }
    }

    let stockInitialized = false;
    let initializedFromOfferId: string | undefined;
    let effectiveRevision = currentRevision;

    if (initializeLocalStockFromOfferId) {
      const sourceResult = results.find(
        (r) => r.offerId === initializeLocalStockFromOfferId,
      );
      const sourceOffer = offerMap.get(initializeLocalStockFromOfferId);

      if (
        sourceOffer &&
        sourceOffer.availableStock > 0 &&
        sourceResult &&
        (sourceResult.status === "linked" ||
          sourceResult.status === "already_linked")
      ) {
        await tx.transaction(async (stockTx) => {
          const [replayedMovement] = await stockTx
            .select({ id: inventoryMovements.id })
            .from(inventoryMovements)
            .where(
              and(
                eq(inventoryMovements.accountId, accountId),
                eq(inventoryMovements.variantId, variantId),
                eq(inventoryMovements.idempotencyKey, trimmedKey),
              ),
            )
            .limit(1);

          if (replayedMovement) {
            stockInitialized = true;
            initializedFromOfferId = sourceOffer.id;
            return;
          }

          const [existingLevel] = await stockTx
            .select()
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.accountId, accountId),
                eq(inventoryLevels.variantId, variantId),
              ),
            )
            .limit(1);

          if (
            existingLevel &&
            (existingLevel.onHand !== 0 || existingLevel.reserved !== 0)
          ) {
            return;
          }

          const [priorMovement] = await stockTx
            .select({ id: inventoryMovements.id })
            .from(inventoryMovements)
            .where(
              and(
                eq(inventoryMovements.accountId, accountId),
                eq(inventoryMovements.variantId, variantId),
              ),
            )
            .limit(1);

          if (priorMovement) {
            return;
          }

          const [priorReservation] = await stockTx
            .select({ id: inventoryReservations.id })
            .from(inventoryReservations)
            .where(
              and(
                eq(inventoryReservations.accountId, accountId),
                eq(inventoryReservations.variantId, variantId),
              ),
            )
            .limit(1);

          if (priorReservation) {
            return;
          }

          const [revResult] = await stockTx
            .insert(variantInventoryRevisions)
            .values({
              accountId,
              variantId,
              revision: 1,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [
                variantInventoryRevisions.accountId,
                variantInventoryRevisions.variantId,
              ],
              set: {
                revision: sql`${variantInventoryRevisions.revision} + 1`,
                updatedAt: now,
              },
            })
            .returning({ revision: variantInventoryRevisions.revision });

          effectiveRevision = revResult?.revision ?? currentRevision + 1;
          const nextStockVersion = (existingLevel?.stockVersion ?? 0) + 1;

          await stockTx
            .insert(inventoryLevels)
            .values({
              accountId,
              variantId,
              onHand: sourceOffer.availableStock,
              reserved: 0,
              stockVersion: nextStockVersion,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [inventoryLevels.accountId, inventoryLevels.variantId],
              set: {
                onHand: sourceOffer.availableStock,
                stockVersion: nextStockVersion,
                updatedAt: now,
              },
            });

          const [openingMovement] = await stockTx
            .insert(inventoryMovements)
            .values({
              accountId,
              variantId,
              type: "OPENING_BALANCE",
              deltaOnHand: sourceOffer.availableStock,
              deltaReserved: 0,
              resultingOnHand: sourceOffer.availableStock,
              resultingReserved: 0,
              resultingStockVersion: nextStockVersion,
              resultingAggregateRevision: effectiveRevision,
              expiresAt: null,
              reason: `Opening balance initialized from marketplace offer ${sourceOffer.externalOfferId}`,
              referenceType: "MANUAL",
              referenceId: sourceOffer.id,
              idempotencyKey: trimmedKey,
              actorId,
              actorType,
            })
            .returning({
              id: inventoryMovements.id,
              createdAt: inventoryMovements.createdAt,
            });

          await createInventoryLotInTx(stockTx, {
            accountId,
            variantId,
            sourceMovementId: openingMovement?.id ?? null,
            receivedAt: openingMovement?.createdAt ?? now,
            expiresAt: null,
            quantity: sourceOffer.availableStock,
            now,
          });

          stockInitialized = true;
          initializedFromOfferId = sourceOffer.id;
          shouldEnqueueSync = true;
        });
      }
    }

    if (shouldEnqueueSync) {
      await enqueueListingInventorySyncsForVariantInTx(
        tx,
        accountId,
        variantId,
        effectiveRevision,
      );
    }

    return {
      linkedCount,
      alreadyLinkedCount,
      conflictCount,
      failedCount,
      stockInitialized,
      initializedFromOfferId,
      results,
    };
  });
}
