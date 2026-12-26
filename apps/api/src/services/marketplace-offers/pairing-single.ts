import { and, eq, isNull, sql } from "drizzle-orm";
import type { AuditActorType } from "@openbase/contracts";
import {
  createInventoryLotInTx,
  enqueueListingInventorySyncsForVariantInTx,
  integrations,
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
  marketplaceOffers,
  productListings,
  productVariants,
  variantInventoryRevisions,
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
    actorType?: AuditActorType;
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
