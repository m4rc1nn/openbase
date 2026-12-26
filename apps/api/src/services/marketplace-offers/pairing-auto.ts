import { and, eq, inArray, isNull, ne, type SQL } from "drizzle-orm";
import {
  ProductStatus,
  type AutoPairConflict,
  type AutoPairMarketplaceOffersRequest,
  type AutoPairMarketplaceOffersResponse,
} from "@openbase/contracts";
import {
  createInventoryLotInTx,
  enqueueListingInventorySyncsForVariantInTx,
  generateUuidV7,
  inventoryLevels,
  inventoryMovements,
  marketplaceOffers,
  productListings,
  products,
  productVariants,
  variantInventoryRevisions,
  type DbExecutor,
} from "@openbase/database";
import { pairMarketplaceOfferInTx } from "./pairing-single";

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

  const baseGeneratedSku = `MARKETPLACE-OFFER-${externalOfferId}`;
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
        skuGenerated,
        externalSku: offer.externalSku ?? null,
        ean: offer.ean,
        name: offer.name,
        imageUrl: offer.imageUrl ?? null,
        priceGross: offer.priceGross,
        currency: offer.currency,
        vatRate: null,
        attributes: {},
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
