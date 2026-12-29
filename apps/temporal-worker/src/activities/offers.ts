import pino from "pino";
import { ApplicationFailure, Context } from "@temporalio/activity";
import { SkuMappingPolicy, type ImportRunConflict } from "@openbase/contracts";
import {
  and,
  eq,
  importRuns,
  integrations,
  lt,
  marketplaceOffers,
  marketplaceOfferSyncRuns,
  ne,
  sql,
} from "@openbase/database";
import {
  persistImportedOfferInTx,
  reconcileImportRunStock,
} from "./offers/import-domain";
import { loadEnv } from "../config/env";
import {
  registerOfferSyncSchedule,
  resolveOfferSyncIntervalMinutes,
} from "../scheduler";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";

export interface ImportOffersPageActivityInput {
  integrationId: string;
  importRunId: string;
}

export interface ImportOffersPageActivityOutput {
  hasMore: boolean;
  processedInPage: number;
  nextOffset: number;
}

export interface ReconcileImportRunStockActivityInput {
  integrationId: string;
  importRunId: string;
}

export interface FailImportRunActivityInput {
  importRunId: string;
  errorSummary: string;
}

const offersActivityLogger = pino({ name: "temporal-worker:offers" });

const SKU_MAPPING_POLICY_MAP: Readonly<
  Record<"GENERATE_INTERNAL" | "USE_EXTERNAL_ID_AS_SKU", SkuMappingPolicy>
> = {
  GENERATE_INTERNAL: SkuMappingPolicy.GENERATE_INTERNAL,
  USE_EXTERNAL_ID_AS_SKU: SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU,
};

export async function importOffersPage(
  context: ActivityContext,
  input: ImportOffersPageActivityInput,
): Promise<ImportOffersPageActivityOutput> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in importOffersPage.",
      "ContextUnavailableError",
    );
  }

  const [run] = await db
    .select()
    .from(importRuns)
    .where(
      and(
        eq(importRuns.id, input.importRunId),
        eq(importRuns.integrationId, input.integrationId),
      ),
    )
    .limit(1);

  if (!run) {
    throw ApplicationFailure.nonRetryable(
      `Import run '${input.importRunId}' not found.`,
      "ImportRunNotFoundError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, input.integrationId),
        eq(integrations.accountId, run.accountId),
      ),
    )
    .limit(1);

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  if (integration.status !== "ACTIVE" || integration.type !== "MARKETPLACE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not an active marketplace integration.`,
      "InactiveIntegrationError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter || typeof adapter.fetchOffers !== "function") {
    throw ApplicationFailure.nonRetryable(
      `Marketplace provider '${integration.provider}' does not support offer import.`,
      "UnsupportedOfferImportError",
    );
  }

  if (run.status === "PENDING") {
    await db
      .update(importRuns)
      .set({
        status: "RUNNING",
        startedAt: run.startedAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(importRuns.id, run.id));
  }

  const currentOffset = run.lastProcessedOffset;
  const effectiveCursor =
    run.lastProcessedCursor ??
    (currentOffset > 0 ? String(currentOffset) : undefined);
  const fetchOffers = adapter.fetchOffers;
  if (!fetchOffers) {
    throw new Error(
      `Marketplace adapter "${integration.provider}" does not implement fetchOffers()`,
    );
  }

  const page = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => fetchOffers.call(adapter, decrypted, effectiveCursor),
  );

  let createdProductsDelta = 0;
  let createdVariantsDelta = 0;
  let linkedListingsDelta = 0;
  let skippedOffersDelta = 0;
  let failedOffersDelta = 0;
  const pageConflicts: ImportRunConflict[] = [];
  const policy = SKU_MAPPING_POLICY_MAP[run.skuMappingPolicy];

  for (let i = 0; i < page.offers.length; i += 1) {
    try {
      Context.current().heartbeat(currentOffset + i);
    } catch {
      // Heartbeat throws outside Temporal runtime.
    }

    const offer = page.offers[i];
    if (!offer) continue;

    try {
      const outcome = await db.transaction(async (tx) =>
        persistImportedOfferInTx(tx, {
          accountId: run.accountId,
          integrationId: integration.id,
          importRunId: run.id,
          provider: integration.provider,
          skuMappingPolicy: policy,
          offer: {
            externalOfferId: offer.externalOfferId,
            externalSku: offer.externalSku,
            name: offer.name,
            ean: offer.ean,
            priceGross: offer.priceGross,
            currency: offer.currency,
            vatRate: offer.vatRate,
            stock: offer.stock,
          },
        }),
      );

      switch (outcome.outcome) {
        case "CREATED_PRODUCT_AND_LISTING":
          createdProductsDelta += 1;
          createdVariantsDelta += 1;
          linkedListingsDelta += 1;
          break;
        case "LINKED_EXISTING_VARIANT":
          linkedListingsDelta += 1;
          break;
        case "SKIPPED_EXISTING_LISTING":
          skippedOffersDelta += 1;
          break;
      }
    } catch (err) {
      failedOffersDelta += 1;
      pageConflicts.push({
        type: "OFFER_ERROR",
        externalOfferId: offer.externalOfferId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const nextOffset =
    page.nextCursor && /^\d+$/.test(page.nextCursor)
      ? Number.parseInt(page.nextCursor, 10)
      : currentOffset + page.offers.length;
  const hasMore = Boolean(page.nextCursor);

  const [latestRun] = await db
    .select()
    .from(importRuns)
    .where(eq(importRuns.id, run.id))
    .limit(1);

  const mergedConflicts = [
    ...(latestRun?.conflicts ?? run.conflicts),
    ...pageConflicts,
  ];

  await db
    .update(importRuns)
    .set({
      totalOffers: page.totalCount ?? latestRun?.totalOffers ?? run.totalOffers,
      processedOffers:
        (latestRun?.processedOffers ?? run.processedOffers) +
        page.offers.length,
      createdProducts:
        (latestRun?.createdProducts ?? run.createdProducts) +
        createdProductsDelta,
      createdVariants:
        (latestRun?.createdVariants ?? run.createdVariants) +
        createdVariantsDelta,
      linkedListings:
        (latestRun?.linkedListings ?? run.linkedListings) + linkedListingsDelta,
      skippedOffers:
        (latestRun?.skippedOffers ?? run.skippedOffers) + skippedOffersDelta,
      failedOffers:
        (latestRun?.failedOffers ?? run.failedOffers) + failedOffersDelta,
      conflictCount: mergedConflicts.length,
      conflicts: mergedConflicts,
      lastProcessedOffset: nextOffset,
      lastProcessedCursor: page.nextCursor ?? null,
      updatedAt: new Date(),
    })
    .where(eq(importRuns.id, run.id));

  return {
    hasMore,
    processedInPage: page.offers.length,
    nextOffset,
  };
}

export async function reconcileImportRunStockOutcome(
  context: ActivityContext,
  input: ReconcileImportRunStockActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client unavailable in reconcileImportRunStockOutcome.",
      "DatabaseUnavailableError",
    );
  }

  const [run] = await db
    .select()
    .from(importRuns)
    .where(
      and(
        eq(importRuns.id, input.importRunId),
        eq(importRuns.integrationId, input.integrationId),
      ),
    )
    .limit(1);

  if (!run) {
    throw ApplicationFailure.nonRetryable(
      `Import run '${input.importRunId}' not found.`,
      "ImportRunNotFoundError",
    );
  }

  const [integration] = await db
    .select({ provider: integrations.provider })
    .from(integrations)
    .where(
      and(
        eq(integrations.id, input.integrationId),
        eq(integrations.accountId, run.accountId),
      ),
    )
    .limit(1);

  const providerDisplayName = integration
    ? context.registry?.getPlugin(integration.provider)?.manifest.displayName
    : undefined;

  const { conflicts: stockConflicts } = await reconcileImportRunStock(db, {
    accountId: run.accountId,
    importRunId: run.id,
    importInitialStock: run.importInitialStock,
    provider: integration?.provider,
    providerDisplayName,
  });

  const allConflicts = [...run.conflicts, ...stockConflicts];
  const finalStatus =
    run.failedOffers > 0 || allConflicts.length > 0
      ? "PARTIALLY_COMPLETED"
      : "COMPLETED";

  const now = new Date();
  await db
    .update(importRuns)
    .set({
      status: finalStatus,
      conflictCount: allConflicts.length,
      conflicts: allConflicts,
      completedAt: now,
      updatedAt: now,
    })
    .where(eq(importRuns.id, run.id));
}

export async function failImportRun(
  context: ActivityContext,
  input: FailImportRunActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(importRuns)
    .set({
      status: "FAILED",
      errorSummary: input.errorSummary,
      completedAt: now,
      updatedAt: now,
    })
    .where(eq(importRuns.id, input.importRunId));
}

export async function importOffersPageActivity(
  input: ImportOffersPageActivityInput,
): Promise<ImportOffersPageActivityOutput> {
  return importOffersPage(getActivityContext(), input);
}

export async function reconcileImportRunStockActivity(
  input: ReconcileImportRunStockActivityInput,
): Promise<void> {
  return reconcileImportRunStockOutcome(getActivityContext(), input);
}

export async function failImportRunActivity(
  input: FailImportRunActivityInput,
): Promise<void> {
  return failImportRun(getActivityContext(), input);
}

export interface SyncMarketplaceOffersPageInput {
  integrationId: string;
  syncRunId?: string;
  offset: number;
  cursor?: string;
  syncStartedAtIso?: string;
}

export interface SyncMarketplaceOffersPageOutput {
  hasMore: boolean;
  nextOffset: number;
  nextCursor?: string;
  fetchedCount: number;
  syncStartedAtIso: string;
}

export interface ArchiveMissingMarketplaceOffersInput {
  integrationId: string;
  syncStartedAtIso: string;
}

export interface ArchiveMissingMarketplaceOffersOutput {
  archivedCount: number;
}

export interface EnsureOfferSyncScheduleInput {
  integrationId: string;
}

export interface CompleteMarketplaceOfferSyncRunInput {
  syncRunId: string;
}

export interface FailMarketplaceOfferSyncRunInput {
  syncRunId: string;
  error: string;
}

/**
 * Fetches one page of marketplace offers and upserts them into
 * `marketplace_offers` without creating products or removing existing
 * `product_listings` links. Updates durable `marketplace_offer_sync_runs`
 * progress when `syncRunId` is provided.
 */
export async function syncMarketplaceOffersPage(
  context: ActivityContext,
  input: SyncMarketplaceOffersPageInput,
): Promise<SyncMarketplaceOffersPageOutput> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in syncMarketplaceOffersPage.",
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

  if (integration.status !== "ACTIVE" || integration.type !== "MARKETPLACE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not an active marketplace integration.`,
      "InactiveIntegrationError",
    );
  }

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter || typeof adapter.fetchOffers !== "function") {
    throw ApplicationFailure.nonRetryable(
      `Marketplace provider '${integration.provider}' does not support offer discovery.`,
      "UnsupportedOfferImportError",
    );
  }

  const startTime = new Date();
  const syncStartedAt = input.syncStartedAtIso
    ? new Date(input.syncStartedAtIso)
    : startTime;
  if (Number.isNaN(syncStartedAt.getTime())) {
    throw ApplicationFailure.nonRetryable(
      `Invalid syncStartedAtIso '${String(input.syncStartedAtIso)}'.`,
      "InvalidSyncTimestampError",
    );
  }

  if (input.syncRunId) {
    await db
      .update(marketplaceOfferSyncRuns)
      .set({
        status: "RUNNING",
        startedAt: sql`COALESCE(${marketplaceOfferSyncRuns.startedAt}, ${startTime.toISOString()}::timestamptz)`,
        updatedAt: startTime,
      })
      .where(
        and(
          eq(marketplaceOfferSyncRuns.id, input.syncRunId),
          eq(marketplaceOfferSyncRuns.integrationId, integration.id),
        ),
      );
  }

  const fetchOffers = adapter.fetchOffers;
  if (!fetchOffers) {
    throw new Error(
      `Marketplace adapter "${integration.provider}" does not implement fetchOffers()`,
    );
  }

  const pageStartMs = Date.now();
  const apiStartMs = Date.now();
  const effectiveCursor =
    input.cursor ?? (input.offset > 0 ? String(input.offset) : undefined);
  const page = await withFreshIntegrationCredentials(
    db,
    vault,
    integration,
    (decrypted) => fetchOffers.call(adapter, decrypted, effectiveCursor),
  );
  const allegroApiMs = Date.now() - apiStartMs;
  const dbStartMs = Date.now();
  const now = new Date();
  const fetchTimestamp =
    now.getTime() < syncStartedAt.getTime() ? syncStartedAt : now;

  if (page.offers.length > 0) {
    try {
      Context.current().heartbeat(input.offset + page.offers.length);
    } catch {
      // Heartbeat throws outside Temporal runtime.
    }

    await db
      .insert(marketplaceOffers)
      .values(
        page.offers.map((offer) => ({
          accountId: integration.accountId,
          integrationId: integration.id,
          externalOfferId: offer.externalOfferId,
          name: offer.name,
          externalSku: offer.externalSku,
          ean: offer.ean,
          priceGross: offer.priceGross,
          currency: offer.currency,
          availableStock: offer.stock,
          publicationStatus: offer.publicationStatus,
          imageUrl: offer.imageUrl ?? null,
          rawData: offer.metadata ?? {},
          lastFetchedAt: fetchTimestamp,
          updatedAt: fetchTimestamp,
        })),
      )
      .onConflictDoUpdate({
        target: [
          marketplaceOffers.integrationId,
          marketplaceOffers.externalOfferId,
        ],
        set: {
          name: sql`excluded.name`,
          externalSku: sql`excluded.external_sku`,
          ean: sql`excluded.ean`,
          priceGross: sql`excluded.price_gross`,
          currency: sql`excluded.currency`,
          availableStock: sql`excluded.available_stock`,
          publicationStatus: sql`excluded.publication_status`,
          imageUrl: sql`excluded.image_url`,
          rawData: sql`excluded.raw_data`,
          lastFetchedAt: fetchTimestamp,
          updatedAt: fetchTimestamp,
        },
      });
  }

  const nextOffset =
    page.nextCursor && /^\d+$/.test(page.nextCursor)
      ? Number.parseInt(page.nextCursor, 10)
      : input.offset + page.offers.length;

  if (input.syncRunId) {
    await db
      .update(marketplaceOfferSyncRuns)
      .set({
        fetchedCount: sql`${marketplaceOfferSyncRuns.fetchedCount} + ${page.offers.length}`,
        processedCount: sql`${marketplaceOfferSyncRuns.processedCount} + ${page.offers.length}`,
        lastProcessedCursor: page.nextCursor ?? String(nextOffset),
        updatedAt: now,
      })
      .where(
        and(
          eq(marketplaceOfferSyncRuns.id, input.syncRunId),
          eq(marketplaceOfferSyncRuns.integrationId, integration.id),
        ),
      );
  }

  const dbPersistMs = Date.now() - dbStartMs;
  const pageTotalMs = Date.now() - pageStartMs;
  offersActivityLogger.info(
    {
      integrationId: integration.id,
      syncRunId: input.syncRunId ?? null,
      offset: input.offset,
      fetchedCount: page.offers.length,
      hasMore: Boolean(page.nextCursor),
      allegroApiMs,
      dbPersistMs,
      pageTotalMs,
    },
    "Synced marketplace offers page",
  );

  return {
    hasMore: Boolean(page.nextCursor),
    nextOffset,
    ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
    fetchedCount: page.offers.length,
    syncStartedAtIso: syncStartedAt.toISOString(),
  };
}

/**
 * Marks previously synced `marketplace_offers` for an integration as `ARCHIVED`
 * when they were not returned during a completed full offer sync pass, without
 * deleting `product_listings` links.
 */
export async function archiveMissingMarketplaceOffers(
  context: ActivityContext,
  input: ArchiveMissingMarketplaceOffersInput,
): Promise<ArchiveMissingMarketplaceOffersOutput> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in archiveMissingMarketplaceOffers.",
      "ContextUnavailableError",
    );
  }

  const syncStartedAt = new Date(input.syncStartedAtIso);
  if (Number.isNaN(syncStartedAt.getTime())) {
    throw ApplicationFailure.nonRetryable(
      `Invalid syncStartedAtIso '${input.syncStartedAtIso}'.`,
      "InvalidSyncTimestampError",
    );
  }

  const now = new Date();
  const updated = await db
    .update(marketplaceOffers)
    .set({
      publicationStatus: "ARCHIVED",
      availableStock: 0,
      updatedAt: now,
    })
    .where(
      and(
        eq(marketplaceOffers.integrationId, input.integrationId),
        lt(marketplaceOffers.lastFetchedAt, syncStartedAt),
        ne(marketplaceOffers.publicationStatus, "ARCHIVED"),
      ),
    )
    .returning({ id: marketplaceOffers.id });

  return { archivedCount: updated.length };
}

export async function ensureOfferSyncSchedule(
  context: ActivityContext,
  input: EnsureOfferSyncScheduleInput,
): Promise<void> {
  if (!context.getTemporalClient) {
    return;
  }

  const env = loadEnv();
  const client = await context.getTemporalClient();
  await registerOfferSyncSchedule({
    client,
    integrationId: input.integrationId,
    intervalMinutes: resolveOfferSyncIntervalMinutes(
      env.ORDER_SYNC_INTERVAL_MINUTES,
    ),
    taskQueue: env.TEMPORAL_TASK_QUEUE,
  });
}

export async function completeMarketplaceOfferSyncRun(
  context: ActivityContext,
  input: CompleteMarketplaceOfferSyncRunInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(marketplaceOfferSyncRuns)
    .set({
      status: "COMPLETED",
      completedAt: now,
      updatedAt: now,
    })
    .where(eq(marketplaceOfferSyncRuns.id, input.syncRunId));
}

export async function failMarketplaceOfferSyncRun(
  context: ActivityContext,
  input: FailMarketplaceOfferSyncRunInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(marketplaceOfferSyncRuns)
    .set({
      status: "FAILED",
      error: input.error,
      completedAt: now,
      updatedAt: now,
    })
    .where(eq(marketplaceOfferSyncRuns.id, input.syncRunId));
}

export async function syncMarketplaceOffersPageActivity(
  input: SyncMarketplaceOffersPageInput,
): Promise<SyncMarketplaceOffersPageOutput> {
  return syncMarketplaceOffersPage(getActivityContext(), input);
}

export async function archiveMissingMarketplaceOffersActivity(
  input: ArchiveMissingMarketplaceOffersInput,
): Promise<ArchiveMissingMarketplaceOffersOutput> {
  return archiveMissingMarketplaceOffers(getActivityContext(), input);
}

export async function ensureOfferSyncScheduleActivity(
  input: EnsureOfferSyncScheduleInput,
): Promise<void> {
  return ensureOfferSyncSchedule(getActivityContext(), input);
}

export async function completeMarketplaceOfferSyncRunActivity(
  input: CompleteMarketplaceOfferSyncRunInput,
): Promise<void> {
  return completeMarketplaceOfferSyncRun(getActivityContext(), input);
}

export async function failMarketplaceOfferSyncRunActivity(
  input: FailMarketplaceOfferSyncRunInput,
): Promise<void> {
  return failMarketplaceOfferSyncRun(getActivityContext(), input);
}
