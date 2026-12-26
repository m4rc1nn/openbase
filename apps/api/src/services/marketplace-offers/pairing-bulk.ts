import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
  AuditActorType,
  BulkPairMarketplaceOffersResponse,
  BulkPairOfferResult,
  BulkUnpairMarketplaceOffersResponse,
  BulkUnpairOfferResult,
} from "@openbase/contracts";
import {
  createInventoryLotInTx,
  enqueueListingInventorySyncsForVariantInTx,
  integrations,
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
  isPgUniqueViolation,
  marketplaceOffers,
  productListings,
  productVariants,
  variantInventoryRevisions,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";
import { PairingDomainError } from "./pairing-single";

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
    actorType?: AuditActorType;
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
