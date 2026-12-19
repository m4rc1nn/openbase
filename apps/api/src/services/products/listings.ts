import {
  and,
  enqueueListingInventorySyncsForVariantInTx,
  eq,
  integrations,
  isNull,
  productListings,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import type {
  CreateProductListingRequest,
  FeatureFlags,
  ProductListing,
  UpdateProductListingRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../../lib/inventory/errors";
import { toProductListingDto } from "./hydration";

export async function createProductListingOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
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

      const [existingListing] = await tx
        .select({
          id: productListings.id,
          variantId: productListings.variantId,
        })
        .from(productListings)
        .where(
          and(
            eq(productListings.accountId, auth.accountId),
            eq(productListings.integrationId, input.integrationId),
            eq(productListings.externalOfferId, input.externalOfferId),
          ),
        )
        .limit(1);

      if (existingListing) {
        throw new ConflictError(
          `Offer '${input.externalOfferId}' is already linked to another product variant.`,
        );
      }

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
}

export async function updateProductListingOperation(
  db: DbClient,
  getFeatureFlags: () => FeatureFlags,
  auth: AuthContext,
  variantId: string,
  listingId: string,
  input: UpdateProductListingRequest,
): Promise<ProductListing> {
  if (
    input.maxPublishedStock !== undefined &&
    !getFeatureFlags().offerMaxStock
  ) {
    throw new ForbiddenError("Offer stock cap feature is disabled.");
  }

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

    const nextSyncEnabled = input.syncStockEnabled ?? existing.syncStockEnabled;
    const nextMaxPublishedStock =
      input.maxPublishedStock === undefined
        ? existing.maxPublishedStock
        : input.maxPublishedStock;
    const maxPublishedStockChanged =
      nextMaxPublishedStock !== existing.maxPublishedStock;

    const [updated] = await tx
      .update(productListings)
      .set({
        externalSku:
          input.externalSku === undefined
            ? existing.externalSku
            : input.externalSku,
        syncStockEnabled: nextSyncEnabled,
        maxPublishedStock: nextMaxPublishedStock,
        updatedAt: new Date(),
      })
      .where(eq(productListings.id, listingId))
      .returning();

    const [integration] = await tx
      .select({ name: integrations.name, provider: integrations.provider })
      .from(integrations)
      .where(eq(integrations.id, existing.integrationId))
      .limit(1);

    if (
      nextSyncEnabled &&
      (!existing.syncStockEnabled || maxPublishedStockChanged)
    ) {
      const [bumpedRev] = await tx
        .insert(variantInventoryRevisions)
        .values({
          accountId: auth.accountId,
          variantId,
          revision: 1,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            variantInventoryRevisions.accountId,
            variantInventoryRevisions.variantId,
          ],
          set: {
            revision: sql`${variantInventoryRevisions.revision} + 1`,
            updatedAt: new Date(),
          },
        })
        .returning({ revision: variantInventoryRevisions.revision });
      const targetRevision = bumpedRev?.revision ?? 1;
      await enqueueListingInventorySyncsForVariantInTx(
        tx,
        auth.accountId,
        variantId,
        targetRevision,
      );
    }

    return toProductListingDto(updated ?? existing, integration);
  });
}

export async function deleteProductListingOperation(
  db: DbClient,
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
}
