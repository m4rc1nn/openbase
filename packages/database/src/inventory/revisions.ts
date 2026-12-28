import { and, eq, sql } from "drizzle-orm";
import { OUTBOX_WORKFLOW_MAP } from "@openbase/contracts";
import { integrations } from "../schema/integrations";
import { variantInventoryRevisions } from "../schema/inventory";
import { productListings } from "../schema/product-listings";
import type { DbExecutor } from "./types";

export async function incrementVariantRevisionAndEnqueueSyncInTx(
  tx: DbExecutor,
  accountId: string,
  variantId: string,
  options: { skipOutboxSync?: boolean; propagateToBundles?: boolean } = {},
): Promise<number> {
  await tx
    .insert(variantInventoryRevisions)
    .values({
      accountId,
      variantId,
      revision: 0,
    })
    .onConflictDoNothing();

  const [updatedRev] = await tx
    .update(variantInventoryRevisions)
    .set({
      revision: sql`${variantInventoryRevisions.revision} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(variantInventoryRevisions.accountId, accountId),
        eq(variantInventoryRevisions.variantId, variantId),
      ),
    )
    .returning({ revision: variantInventoryRevisions.revision });

  const newRevision = updatedRev?.revision ?? 1;

  if (!options.skipOutboxSync) {
    await enqueueListingInventorySyncsForVariantInTx(
      tx,
      accountId,
      variantId,
      newRevision,
    );
    if (options.propagateToBundles !== false) {
      const { enqueueParentBundleSyncsInTx } = await import("./bundles");
      await enqueueParentBundleSyncsInTx(tx, accountId, variantId);
    }
  }

  return newRevision;
}

export async function enqueueListingInventorySyncsForVariantInTx(
  tx: DbExecutor,
  accountId: string,
  variantId: string,
  revision: number,
): Promise<number> {
  const activeListings = await tx
    .select({
      listingId: productListings.id,
      integrationId: productListings.integrationId,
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
        eq(productListings.accountId, accountId),
        eq(productListings.variantId, variantId),
        eq(productListings.syncStockEnabled, true),
        eq(integrations.type, "MARKETPLACE"),
        eq(integrations.status, "ACTIVE"),
      ),
    );

  if (activeListings.length === 0) {
    return 0;
  }

  for (const listing of activeListings) {
    await tx
      .update(productListings)
      .set({
        requestedVersion: sql`GREATEST(${productListings.requestedVersion}, ${revision})`,
      })
      .where(eq(productListings.id, listing.listingId));
  }

  const outboxRows = activeListings.map((listing) => ({
    accountId,
    eventType: OUTBOX_WORKFLOW_MAP.syncInventoryWorkflow,
    aggregateType: "product_listing",
    aggregateId: listing.listingId,
    payload: {
      integrationId: listing.integrationId,
      listingId: listing.listingId,
      variantId,
      requestedRevision: revision,
    },
    deduplicationKey: `inventory-sync:${listing.listingId}:${revision}`,
  }));

  const { outboxEvents } = await import("../schema/outbox-events");
  await tx.insert(outboxEvents).values(outboxRows).onConflictDoNothing();

  return activeListings.length;
}
