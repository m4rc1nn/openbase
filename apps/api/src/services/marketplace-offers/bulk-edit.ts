import { createHash } from "node:crypto";
import {
  and,
  asc,
  auditLogs,
  enqueueListingInventorySyncsForVariantInTx,
  eq,
  inArray,
  integrations,
  marketplaceOffers,
  productBulkEdits,
  productListings,
  products,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  BulkEditEntityType,
  type BulkEditOfferLatestValues,
  type BulkEditOfferPreviewRow,
  type BulkEditOfferRowResult,
  type BulkEditOffersPreviewRequest,
  type BulkEditOffersPreviewResponse,
  type BulkEditOffersRequest,
  type BulkEditOffersResponse,
  type FeatureFlags,
} from "@openbase/contracts";
import {
  ForbiddenError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../../lib/inventory/errors";
import { resolveSelectionEntityIds } from "../bulk-edit/selections.service";

function isBulkEditOffersResponse(
  value: unknown,
): value is BulkEditOffersResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "results" in value &&
    Array.isArray(value.results) &&
    "updatedCount" in value
  );
}

class OfferRowConflictError extends Error {}
class OfferRowValidationError extends Error {}

export async function previewBulkEditOffersOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  auth: AuthContext,
  input: BulkEditOffersPreviewRequest,
): Promise<BulkEditOffersPreviewResponse> {
  const canEditOffers = auth.scopes.includes("products:write");
  const featureFlags = getFeatureFlags();

  const resolved = await resolveSelectionEntityIds(
    db,
    auth,
    BulkEditEntityType.MARKETPLACE_OFFERS,
    input.offerIds,
    input.selectionId,
    input.offset,
    input.limit,
  );

  if (resolved.ids.length === 0) {
    return {
      canEditOffers,
      offerMaxStockEnabled: featureFlags.offerMaxStock,
      totalCount: resolved.totalCount,
      rows: [],
    };
  }

  const offerRows = await db
    .select({
      offer: marketplaceOffers,
      integrationName: integrations.name,
      integrationProvider: integrations.provider,
      listing: productListings,
      variantSku: productVariants.sku,
      productName: products.name,
    })
    .from(marketplaceOffers)
    .innerJoin(
      integrations,
      and(
        eq(integrations.id, marketplaceOffers.integrationId),
        eq(integrations.accountId, marketplaceOffers.accountId),
      ),
    )
    .leftJoin(
      productListings,
      and(
        eq(productListings.accountId, marketplaceOffers.accountId),
        eq(productListings.integrationId, marketplaceOffers.integrationId),
        eq(productListings.externalOfferId, marketplaceOffers.externalOfferId),
      ),
    )
    .leftJoin(
      productVariants,
      and(
        eq(productVariants.id, productListings.variantId),
        eq(productVariants.accountId, productListings.accountId),
      ),
    )
    .leftJoin(
      products,
      and(
        eq(products.id, productVariants.productId),
        eq(products.accountId, productVariants.accountId),
      ),
    )
    .where(
      and(
        eq(marketplaceOffers.accountId, auth.accountId),
        inArray(marketplaceOffers.id, [...resolved.ids]),
      ),
    )
    .orderBy(asc(marketplaceOffers.name));

  const rows: BulkEditOfferPreviewRow[] = offerRows.map((row) => {
    const isArchived = row.offer.publicationStatus === "ARCHIVED";
    const hasListing = Boolean(row.listing);
    const editable = hasListing && !isArchived;
    let nonEditableReason: string | undefined;
    if (isArchived) {
      nonEditableReason = "ARCHIVED";
    } else if (!hasListing) {
      nonEditableReason = "UNLINKED";
    }

    return {
      offerId: row.offer.id,
      listingId: row.listing ? row.listing.id : null,
      integrationId: row.offer.integrationId,
      integrationName: row.integrationName,
      integrationProvider: row.integrationProvider,
      externalOfferId: row.offer.externalOfferId,
      title: row.offer.name,
      imageUrl: row.offer.imageUrl ?? null,
      publicationStatus: row.offer.publicationStatus ?? null,
      linkedProductName: row.productName ?? null,
      linkedVariantSku: row.variantSku ?? null,
      syncStockEnabled: row.listing ? row.listing.syncStockEnabled : null,
      maxPublishedStock: row.listing ? row.listing.maxPublishedStock : null,
      listingUpdatedAt: row.listing
        ? row.listing.updatedAt.toISOString()
        : null,
      editable,
      ...(nonEditableReason ? { nonEditableReason } : {}),
    };
  });

  return {
    canEditOffers,
    offerMaxStockEnabled: featureFlags.offerMaxStock,
    totalCount: resolved.totalCount,
    rows,
  };
}

export async function bulkEditOffersOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  auth: AuthContext,
  input: BulkEditOffersRequest,
  idempotencyKey?: string,
): Promise<BulkEditOffersResponse> {
  if (!auth.scopes.includes("products:write")) {
    throw new ForbiddenError(
      "Missing required permission 'products:write' for offer edits.",
    );
  }

  const hasAnyEdit = input.rows.some(
    (r) =>
      r.syncStockEnabled !== undefined || r.maxPublishedStock !== undefined,
  );
  if (!hasAnyEdit) {
    throw new UnprocessableEntityError(
      "At least one editable offer field must be provided.",
    );
  }

  const featureFlags = getFeatureFlags();
  const setsPositiveCap = input.rows.some(
    (r) => r.maxPublishedStock !== undefined && r.maxPublishedStock !== null,
  );
  if (setsPositiveCap && !featureFlags.offerMaxStock) {
    throw new ForbiddenError(
      "Offer max published stock cap is disabled by configuration.",
    );
  }

  const scopedKey = idempotencyKey ? `offers:${idempotencyKey}` : undefined;
  const requestHash = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");

  if (scopedKey) {
    const [existing] = await db
      .select()
      .from(productBulkEdits)
      .where(
        and(
          eq(productBulkEdits.accountId, auth.accountId),
          eq(productBulkEdits.idempotencyKey, scopedKey),
        ),
      )
      .limit(1);

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new UnprocessableEntityError(
          "Idempotency-Key has already been used with a different bulk edit payload.",
        );
      }
      const cached: unknown = existing.responsePayload;
      if (isBulkEditOffersResponse(cached)) {
        return {
          ...cached,
          replayed: true,
        };
      }
    }
  }

  const loadLatestValues = async (
    listingId: string,
  ): Promise<BulkEditOfferLatestValues | undefined> => {
    const [listing] = await db
      .select()
      .from(productListings)
      .where(
        and(
          eq(productListings.accountId, auth.accountId),
          eq(productListings.id, listingId),
        ),
      )
      .limit(1);
    if (!listing) return undefined;
    return {
      syncStockEnabled: listing.syncStockEnabled,
      maxPublishedStock: listing.maxPublishedStock,
      listingUpdatedAt: listing.updatedAt.toISOString(),
    };
  };

  const results: BulkEditOfferRowResult[] = [];
  let updatedCount = 0;
  let conflictCount = 0;
  let errorCount = 0;

  for (const row of input.rows) {
    try {
      const latestValues = await db.transaction(async (tx) => {
        const [listing] = await tx
          .select()
          .from(productListings)
          .where(
            and(
              eq(productListings.accountId, auth.accountId),
              eq(productListings.id, row.listingId),
            ),
          )
          .for("update");

        if (!listing) {
          throw new OfferRowValidationError(
            `Offer listing '${row.listingId}' not found.`,
          );
        }

        const [offer] = await tx
          .select({ publicationStatus: marketplaceOffers.publicationStatus })
          .from(marketplaceOffers)
          .where(
            and(
              eq(marketplaceOffers.accountId, auth.accountId),
              eq(marketplaceOffers.integrationId, listing.integrationId),
              eq(marketplaceOffers.externalOfferId, listing.externalOfferId),
            ),
          )
          .limit(1);

        if (offer?.publicationStatus === "ARCHIVED") {
          throw new OfferRowValidationError(
            "Archived offers cannot be edited in bulk.",
          );
        }

        if (listing.updatedAt.toISOString() !== row.expectedListingUpdatedAt) {
          throw new OfferRowConflictError(
            "Offer listing was modified by another operation.",
          );
        }

        const nextSyncStockEnabled =
          row.syncStockEnabled ?? listing.syncStockEnabled;
        const nextMaxPublishedStock =
          row.maxPublishedStock === undefined
            ? listing.maxPublishedStock
            : row.maxPublishedStock;
        const maxPublishedStockChanged =
          nextMaxPublishedStock !== listing.maxPublishedStock;
        const now = new Date();

        await tx
          .update(productListings)
          .set({
            syncStockEnabled: nextSyncStockEnabled,
            maxPublishedStock: nextMaxPublishedStock,
            updatedAt: now,
          })
          .where(eq(productListings.id, listing.id));

        if (
          nextSyncStockEnabled &&
          (!listing.syncStockEnabled || maxPublishedStockChanged)
        ) {
          const [bumpedRev] = await tx
            .insert(variantInventoryRevisions)
            .values({
              accountId: auth.accountId,
              variantId: listing.variantId,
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
          const targetRevision = bumpedRev?.revision ?? 1;
          await enqueueListingInventorySyncsForVariantInTx(
            tx,
            auth.accountId,
            listing.variantId,
            targetRevision,
          );
        }

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "product_listing.bulk_updated",
          resource: "product_listings",
          resourceId: listing.id,
          changes: {
            ...(row.syncStockEnabled !== undefined
              ? {
                  syncStockEnabled: {
                    from: listing.syncStockEnabled,
                    to: nextSyncStockEnabled,
                  },
                }
              : {}),
            ...(row.maxPublishedStock !== undefined
              ? {
                  maxPublishedStock: {
                    from: listing.maxPublishedStock,
                    to: nextMaxPublishedStock,
                  },
                }
              : {}),
          },
        });

        return {
          syncStockEnabled: nextSyncStockEnabled,
          maxPublishedStock: nextMaxPublishedStock,
          listingUpdatedAt: now.toISOString(),
        };
      });

      updatedCount += 1;
      results.push({
        offerId: row.offerId,
        listingId: row.listingId,
        status: "UPDATED",
        latestValues,
      });
    } catch (err) {
      const latestValues = await loadLatestValues(row.listingId);
      if (err instanceof OfferRowConflictError) {
        conflictCount += 1;
        results.push({
          offerId: row.offerId,
          listingId: row.listingId,
          status: "CONFLICT",
          error: err.message,
          latestValues,
        });
      } else if (err instanceof OfferRowValidationError) {
        errorCount += 1;
        results.push({
          offerId: row.offerId,
          listingId: row.listingId,
          status: "VALIDATION_ERROR",
          error: err.message,
          latestValues,
        });
      } else {
        errorCount += 1;
        results.push({
          offerId: row.offerId,
          listingId: row.listingId,
          status: "VALIDATION_ERROR",
          error: err instanceof Error ? err.message : String(err),
          latestValues,
        });
      }
    }
  }

  const response: BulkEditOffersResponse = {
    replayed: false,
    updatedCount,
    conflictCount,
    errorCount,
    results,
  };

  if (scopedKey) {
    try {
      await db.insert(productBulkEdits).values({
        accountId: auth.accountId,
        idempotencyKey: scopedKey,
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
              eq(productBulkEdits.idempotencyKey, scopedKey),
            ),
          )
          .limit(1);
        if (
          concurrent &&
          concurrent.requestHash === requestHash &&
          isBulkEditOffersResponse(concurrent.responsePayload)
        ) {
          return {
            ...concurrent.responsePayload,
            replayed: true,
          };
        }
      }
      throw err;
    }
  }

  return response;
}
