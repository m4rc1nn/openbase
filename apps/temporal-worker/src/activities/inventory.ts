import { ApplicationFailure, Context } from "@temporalio/activity";
import { computeSellableStock } from "@openbase/contracts";
import {
  and,
  computeBundleSellableInTx,
  eq,
  integrations,
  inventoryLevels,
  lt,
  marketplaceOffers,
  productListings,
  productVariants,
  variantInventoryRevisions,
} from "@openbase/database";
import { isRecord } from "@openbase/integrations-core";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";

export interface InventoryStockItem {
  sku: string;
  stock: number;
  version: number;
}

export interface PushInventoryStockActivityInput {
  integrationId: string;
  items: InventoryStockItem[];
}

export interface PushInventoryStockActivityOutput {
  pushedCount: number;
  skippedCount: number;
}

function extractInventoryVersions(
  config: Record<string, unknown>,
): Record<string, number> {
  const versions: Record<string, number> = {};
  const raw = config.inventoryVersions;
  if (!isRecord(raw)) {
    return versions;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number") {
      versions[key] = value;
    }
  }
  return versions;
}

export async function pushInventoryStock(
  context: ActivityContext,
  input: PushInventoryStockActivityInput,
): Promise<PushInventoryStockActivityOutput> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in pushInventoryStock.",
      "ContextUnavailableError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active.`,
      "InactiveIntegrationError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  const config = isRecord(integration.config) ? integration.config : {};
  const knownVersions = extractInventoryVersions(config);

  const validItems: Array<{ sku: string; stock: number }> = [];
  let skippedCount = 0;

  for (let i = 0; i < input.items.length; i += 1) {
    try {
      Context.current().heartbeat(i);
    } catch {
      // Heartbeat throws when invoked directly in unit tests outside Temporal runtime.
    }

    const item = input.items[i];
    if (!item) {
      continue;
    }
    const previousVersion = knownVersions[item.sku] ?? -1;

    if (item.version <= previousVersion) {
      skippedCount += 1;
      continue;
    }

    validItems.push({
      sku: item.sku,
      stock: item.stock,
    });
    knownVersions[item.sku] = item.version;
  }

  if (validItems.length > 0) {
    await withFreshIntegrationCredentials(db, vault, integration, (decrypted) =>
      adapter.syncInventory(decrypted, validItems),
    );

    await db
      .update(integrations)
      .set({
        config: {
          ...config,
          inventoryVersions: knownVersions,
        },
        updatedAt: new Date(),
      })
      .where(eq(integrations.id, integration.id));
  }

  return {
    pushedCount: validItems.length,
    skippedCount,
  };
}

export async function pushInventoryStockActivity(
  input: PushInventoryStockActivityInput,
): Promise<PushInventoryStockActivityOutput> {
  const context = getActivityContext();
  return pushInventoryStock(context, input);
}

export interface SyncListingStockActivityInput {
  integrationId: string;
  listingId: string;
}

export interface SyncListingStockActivityOutput {
  pushed: boolean;
  currentRevision: number;
  requestedVersion: number;
  lastSyncedVersion: number;
  pushedStock: number | null;
}

/**
 * Reads the latest PostgreSQL inventory state for a single listing and pushes
 * aggregate `sellable` stock to the marketplace adapter, guarding against
 * stale version regressions.
 */
export async function syncListingStock(
  context: ActivityContext,
  input: SyncListingStockActivityInput,
): Promise<SyncListingStockActivityOutput> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in syncListingStock.",
      "ContextUnavailableError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId))
    .limit(1);

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active.`,
      "InactiveIntegrationError",
    );
  }

  const [listing] = await db
    .select()
    .from(productListings)
    .where(
      and(
        eq(productListings.id, input.listingId),
        eq(productListings.integrationId, input.integrationId),
      ),
    )
    .limit(1);

  if (!listing) {
    throw ApplicationFailure.nonRetryable(
      `Product listing '${input.listingId}' not found.`,
      "ListingNotFoundError",
    );
  }

  const [revRow] = await db
    .select({ revision: variantInventoryRevisions.revision })
    .from(variantInventoryRevisions)
    .where(
      and(
        eq(variantInventoryRevisions.accountId, listing.accountId),
        eq(variantInventoryRevisions.variantId, listing.variantId),
      ),
    )
    .limit(1);

  const currentRevision = revRow?.revision ?? 0;

  if (
    !listing.syncStockEnabled ||
    currentRevision <= listing.lastSyncedVersion
  ) {
    return {
      pushed: false,
      currentRevision,
      requestedVersion: listing.requestedVersion,
      lastSyncedVersion: listing.lastSyncedVersion,
      pushedStock: null,
    };
  }

  const [variant] = await db
    .select({ sku: productVariants.sku, kind: productVariants.kind })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, listing.accountId),
        eq(productVariants.id, listing.variantId),
      ),
    )
    .limit(1);

  let totalSellable: number;
  if (variant?.kind === "BUNDLE") {
    const bundleStock = await computeBundleSellableInTx(
      db,
      listing.accountId,
      listing.variantId,
    );
    totalSellable = bundleStock.sellable;
  } else {
    const levelRows = await db
      .select({
        onHand: inventoryLevels.onHand,
        reserved: inventoryLevels.reserved,
        safetyStock: inventoryLevels.safetyStock,
      })
      .from(inventoryLevels)
      .where(
        and(
          eq(inventoryLevels.accountId, listing.accountId),
          eq(inventoryLevels.variantId, listing.variantId),
        ),
      );

    totalSellable = levelRows.reduce(
      (sum, lvl) =>
        sum + computeSellableStock(lvl.onHand, lvl.reserved, lvl.safetyStock),
      0,
    );
  }

  // Always enforce an existing persisted maxPublishedStock cap even if the
  // UI/API configuration flag is disabled; never silently increase offer stock.
  const effectiveStock =
    listing.maxPublishedStock !== null &&
    listing.maxPublishedStock !== undefined
      ? Math.min(totalSellable, listing.maxPublishedStock)
      : totalSellable;

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  try {
    Context.current().heartbeat(currentRevision);
  } catch {
    // Heartbeat throws outside Temporal runtime.
  }

  try {
    await withFreshIntegrationCredentials(db, vault, integration, (decrypted) =>
      adapter.syncInventory(decrypted, [
        {
          sku: variant?.sku ?? listing.externalOfferId,
          externalOfferId: listing.externalOfferId,
          stock: effectiveStock,
        },
      ]),
    );

    const now = new Date();
    await db
      .update(productListings)
      .set({
        lastSyncedStock: effectiveStock,
        lastSyncedVersion: currentRevision,
        lastSyncedAt: now,
        lastSyncError: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(productListings.id, listing.id),
          lt(productListings.lastSyncedVersion, currentRevision),
        ),
      );

    await db
      .update(marketplaceOffers)
      .set({
        availableStock: effectiveStock,
        updatedAt: now,
      })
      .where(
        and(
          eq(marketplaceOffers.accountId, listing.accountId),
          eq(marketplaceOffers.integrationId, listing.integrationId),
          eq(marketplaceOffers.externalOfferId, listing.externalOfferId),
        ),
      );

    return {
      pushed: true,
      currentRevision,
      requestedVersion: listing.requestedVersion,
      lastSyncedVersion: currentRevision,
      pushedStock: effectiveStock,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(productListings)
      .set({
        lastSyncError: message,
        updatedAt: new Date(),
      })
      .where(eq(productListings.id, listing.id));
    throw err;
  }
}

export async function syncListingStockActivity(
  input: SyncListingStockActivityInput,
): Promise<SyncListingStockActivityOutput> {
  return syncListingStock(getActivityContext(), input);
}
