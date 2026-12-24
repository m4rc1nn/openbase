import { ne } from "drizzle-orm";
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  integrations,
  isNotNull,
  isNull,
  lt,
  marketplaceOffers,
  marketplaceOfferSyncRuns,
  or,
  outboxEvents,
  productListings,
  products,
  productVariants,
  sql,
  type DbClient,
  type SQL,
} from "@openbase/database";
import {
  autoPairMarketplaceOffersInTx,
  bulkPairMarketplaceOffers,
  bulkUnpairMarketplaceOffersInTx,
  PairingDomainError,
  pairMarketplaceOfferInTx,
  unpairMarketplaceOfferInTx,
} from "./marketplace-offers/pairing-domain";
import type { AuthContext } from "@openbase/authorization";
import { escapeLikePattern } from "../lib/sql";
import {
  bulkEditOffersOperation,
  previewBulkEditOffersOperation,
} from "./marketplace-offers/bulk-edit";
import {
  computeOfferSyncStatus,
  MarketplaceOfferSyncRunStatus,
  OfferLinkFilter,
  OfferSyncStatus,
  OUTBOX_WORKFLOW_MAP,
  parseFeatureFlagsFromEnv,
  ProductVariantKind,
  type AutoPairMarketplaceOffersRequest,
  type AutoPairMarketplaceOffersResponse,
  type BulkEditOffersPreviewRequest,
  type BulkEditOffersPreviewResponse,
  type BulkEditOffersRequest,
  type BulkEditOffersResponse,
  type BulkPairMarketplaceOffersRequest,
  type BulkPairMarketplaceOffersResponse,
  type BulkUnpairMarketplaceOffersRequest,
  type BulkUnpairMarketplaceOffersResponse,
  type FeatureFlags,
  type ListMarketplaceOffersResponse,
  type ListMarketplaceOfferSyncRunsResponse,
  type MarketplaceOfferDetail,
  type MarketplaceOfferLinkedVariant,
  type MarketplaceOffersQuery,
  type MarketplaceOfferSummary,
  type MarketplaceOfferSyncRun,
  type PairMarketplaceOfferRequest,
  type SyncMarketplaceOffersResponse,
} from "@openbase/contracts";
import {
  NotFoundError,
  ConflictError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import { decodeOrdersCursor, encodeOrdersCursor } from "./orders.service";
import {
  loadRolledUpBundleCosts,
  type ResolvedVariantCost,
} from "./orders/cost-resolution";

export interface MarketplaceOffersService {
  listOffers(
    auth: AuthContext,
    query: MarketplaceOffersQuery,
  ): Promise<ListMarketplaceOffersResponse>;
  getOfferDetail(
    auth: AuthContext,
    offerId: string,
  ): Promise<MarketplaceOfferDetail>;
  syncOffers(
    auth: AuthContext,
    integrationId: string,
  ): Promise<SyncMarketplaceOffersResponse>;
  listSyncRuns(
    auth: AuthContext,
    integrationId: string,
  ): Promise<ListMarketplaceOfferSyncRunsResponse>;
  getSyncRun(
    auth: AuthContext,
    integrationId: string,
    syncRunId: string,
  ): Promise<MarketplaceOfferSyncRun>;
  pairOffer(
    auth: AuthContext,
    offerId: string,
    input: PairMarketplaceOfferRequest,
  ): Promise<{ listingId: string }>;
  unpairOffer(auth: AuthContext, offerId: string): Promise<void>;
  bulkUnpairOffers(
    auth: AuthContext,
    input: BulkUnpairMarketplaceOffersRequest,
  ): Promise<BulkUnpairMarketplaceOffersResponse>;
  bulkPairOffers(
    auth: AuthContext,
    input: BulkPairMarketplaceOffersRequest,
  ): Promise<BulkPairMarketplaceOffersResponse>;
  autoPairOffers(
    auth: AuthContext,
    input: AutoPairMarketplaceOffersRequest,
  ): Promise<AutoPairMarketplaceOffersResponse>;
  previewBulkEditOffers(
    auth: AuthContext,
    input: BulkEditOffersPreviewRequest,
  ): Promise<BulkEditOffersPreviewResponse>;
  bulkEditOffers(
    auth: AuthContext,
    input: BulkEditOffersRequest,
    idempotencyKey?: string,
  ): Promise<BulkEditOffersResponse>;
}

function mapPairingError(err: unknown): never {
  if (err instanceof PairingDomainError) {
    switch (err.code) {
      case "OFFER_NOT_FOUND":
      case "VARIANT_NOT_FOUND":
      case "LISTING_NOT_FOUND":
        throw new NotFoundError(err.message);
      case "INTEGRATION_NOT_ACTIVE":
      case "OFFER_ARCHIVED":
      case "IDEMPOTENCY_KEY_REQUIRED":
      case "WAREHOUSE_NOT_FOUND":
        throw new UnprocessableEntityError(err.message);
      case "STOCK_ALREADY_EXISTS":
      case "STOCK_HISTORY_EXISTS":
        throw new ConflictError(err.message);
    }
  }
  throw err;
}

const STALE_PENDING_RUN_MS = 2 * 60 * 1000;
const STALE_RUNNING_RUN_MS = 10 * 60 * 1000;

async function recoverStaleSyncRuns(
  db: Pick<DbClient, "update">,
  accountId: string,
  integrationId: string,
): Promise<void> {
  const now = new Date();
  const pendingCutoff = new Date(now.getTime() - STALE_PENDING_RUN_MS);
  const runningCutoff = new Date(now.getTime() - STALE_RUNNING_RUN_MS);

  await db
    .update(marketplaceOfferSyncRuns)
    .set({
      status: "FAILED",
      error:
        "Offer sync did not start in time. Verify that temporal-worker is running, then retry.",
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(marketplaceOfferSyncRuns.accountId, accountId),
        eq(marketplaceOfferSyncRuns.integrationId, integrationId),
        eq(marketplaceOfferSyncRuns.status, "PENDING"),
        lt(marketplaceOfferSyncRuns.updatedAt, pendingCutoff),
      ),
    );

  await db
    .update(marketplaceOfferSyncRuns)
    .set({
      status: "FAILED",
      error: "Offer sync stalled without progress and timed out. Please retry.",
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(marketplaceOfferSyncRuns.accountId, accountId),
        eq(marketplaceOfferSyncRuns.integrationId, integrationId),
        eq(marketplaceOfferSyncRuns.status, "RUNNING"),
        lt(marketplaceOfferSyncRuns.updatedAt, runningCutoff),
      ),
    );
}

function toSyncRunStatus(status: string): MarketplaceOfferSyncRunStatus {
  switch (status) {
    case "RUNNING":
      return MarketplaceOfferSyncRunStatus.RUNNING;
    case "COMPLETED":
      return MarketplaceOfferSyncRunStatus.COMPLETED;
    case "FAILED":
      return MarketplaceOfferSyncRunStatus.FAILED;
    default:
      return MarketplaceOfferSyncRunStatus.PENDING;
  }
}

function toSyncRunDto(
  row: typeof marketplaceOfferSyncRuns.$inferSelect,
): MarketplaceOfferSyncRun {
  return {
    id: row.id,
    accountId: row.accountId,
    integrationId: row.integrationId,
    status: toSyncRunStatus(row.status),
    fetchedCount: row.fetchedCount,
    processedCount: row.processedCount,
    failedCount: row.failedCount,
    lastProcessedCursor: row.lastProcessedCursor,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function resolveMarketplaceOfferUrl(
  provider: string,
  integrationConfig: Record<string, unknown>,
  externalOfferId: string,
): string | null {
  if (provider === "ALLEGRO") {
    const isSandbox =
      integrationConfig.sandbox === true ||
      integrationConfig.environment === "SANDBOX" ||
      integrationConfig.environment === "sandbox";
    const host = isSandbox
      ? "https://allegro.pl.allegrosandbox.pl"
      : "https://allegro.pl";
    return `${host}/oferta/${encodeURIComponent(externalOfferId)}`;
  }
  return null;
}

function mapLinkedVariant(
  listing: typeof productListings.$inferSelect | null,
  variant: typeof productVariants.$inferSelect | null,
  productName: string | null,
  costOptions?: {
    readonly includePurchaseCost: boolean;
    readonly rolledUpBundleCost: ResolvedVariantCost | null;
  },
): MarketplaceOfferLinkedVariant | null {
  if (!listing || !variant) {
    return null;
  }
  const kind =
    variant.kind === "BUNDLE"
      ? ProductVariantKind.BUNDLE
      : ProductVariantKind.STANDARD;
  const includePurchaseCost = costOptions?.includePurchaseCost ?? false;
  const purchasePriceGross =
    kind === ProductVariantKind.BUNDLE
      ? (costOptions?.rolledUpBundleCost?.purchasePriceGross ?? null)
      : variant.purchasePriceGross;
  const currency =
    kind === ProductVariantKind.BUNDLE
      ? (costOptions?.rolledUpBundleCost?.currency ?? variant.currency)
      : variant.currency;

  return {
    listingId: listing.id,
    variantId: variant.id,
    productId: variant.productId,
    productName: productName ?? variant.name,
    variantName: variant.name,
    sku: variant.sku,
    ean: variant.ean,
    syncStockEnabled: listing.syncStockEnabled,
    maxPublishedStock: listing.maxPublishedStock,
    requestedVersion: listing.requestedVersion,
    lastSyncedStock: listing.lastSyncedStock,
    lastSyncedVersion: listing.lastSyncedVersion,
    lastSyncedAt: listing.lastSyncedAt
      ? listing.lastSyncedAt.toISOString()
      : null,
    lastSyncError: listing.lastSyncError,
    syncStatus: computeOfferSyncStatus({
      syncStockEnabled: listing.syncStockEnabled,
      requestedVersion: listing.requestedVersion,
      lastSyncedVersion: listing.lastSyncedVersion,
      lastSyncError: listing.lastSyncError,
    }),
    kind,
    ...(includePurchaseCost
      ? {
          purchasePriceGross,
          currency,
        }
      : {}),
  };
}

export function createDrizzleMarketplaceOffersService(
  db: DbClient,
  options?: {
    readonly getFeatureFlags?: () => FeatureFlags;
  },
): MarketplaceOffersService {
  const getFeatureFlags =
    options?.getFeatureFlags ?? (() => parseFeatureFlagsFromEnv(process.env));
  return {
    async listOffers(
      auth: AuthContext,
      query: MarketplaceOffersQuery,
    ): Promise<ListMarketplaceOffersResponse> {
      const limit = query.limit ?? 50;
      const baseConditions: SQL[] = [
        eq(marketplaceOffers.accountId, auth.accountId),
      ];

      if (query.publicationStatus !== "ARCHIVED") {
        baseConditions.push(
          ne(marketplaceOffers.publicationStatus, "ARCHIVED"),
        );
      }

      if (query.integrationId) {
        baseConditions.push(
          eq(marketplaceOffers.integrationId, query.integrationId),
        );
      }

      const [counts] = await db
        .select({
          total: sql<number>`count(*)::int`,
          linked: sql<number>`count(${productListings.id})::int`,
          syncFailed: sql<number>`count(*) FILTER (WHERE ${productListings.id} IS NOT NULL AND ${productListings.syncStockEnabled} = true AND ${productListings.lastSyncError} IS NOT NULL)::int`,
          syncPending: sql<number>`count(*) FILTER (WHERE ${productListings.id} IS NOT NULL AND ${productListings.syncStockEnabled} = true AND ${productListings.lastSyncError} IS NULL AND ${productListings.lastSyncedVersion} < ${productListings.requestedVersion})::int`,
        })
        .from(marketplaceOffers)
        .leftJoin(
          productListings,
          and(
            eq(productListings.accountId, marketplaceOffers.accountId),
            eq(productListings.integrationId, marketplaceOffers.integrationId),
            eq(
              productListings.externalOfferId,
              marketplaceOffers.externalOfferId,
            ),
          ),
        )
        .where(and(...baseConditions));

      const total = counts?.total ?? 0;
      const linked = counts?.linked ?? 0;
      const syncFailed = counts?.syncFailed ?? 0;
      const syncPending = counts?.syncPending ?? 0;

      const conditions: SQL[] = [...baseConditions];

      if (query.linkStatus === OfferLinkFilter.LINKED) {
        conditions.push(isNotNull(productListings.id));
      } else if (query.linkStatus === OfferLinkFilter.UNLINKED) {
        conditions.push(isNull(productListings.id));
      }

      if (query.publicationStatus) {
        conditions.push(
          eq(marketplaceOffers.publicationStatus, query.publicationStatus),
        );
      }

      if (query.syncStatus) {
        conditions.push(isNotNull(productListings.id));
        switch (query.syncStatus) {
          case OfferSyncStatus.DISABLED:
            conditions.push(eq(productListings.syncStockEnabled, false));
            break;
          case OfferSyncStatus.FAILED:
            conditions.push(eq(productListings.syncStockEnabled, true));
            conditions.push(isNotNull(productListings.lastSyncError));
            break;
          case OfferSyncStatus.PENDING:
            conditions.push(eq(productListings.syncStockEnabled, true));
            conditions.push(isNull(productListings.lastSyncError));
            conditions.push(
              sql`${productListings.lastSyncedVersion} < ${productListings.requestedVersion}`,
            );
            break;
          case OfferSyncStatus.SYNCED:
            conditions.push(eq(productListings.syncStockEnabled, true));
            conditions.push(isNull(productListings.lastSyncError));
            conditions.push(
              sql`${productListings.lastSyncedVersion} >= ${productListings.requestedVersion}`,
            );
            break;
        }
      }

      if (query.search) {
        const pattern = `%${escapeLikePattern(query.search)}%`;
        const searchCond = or(
          ilike(marketplaceOffers.name, pattern),
          ilike(marketplaceOffers.externalOfferId, pattern),
          ilike(marketplaceOffers.externalSku, pattern),
          ilike(marketplaceOffers.ean, pattern),
        );
        if (searchCond) {
          conditions.push(searchCond);
        }
      }

      const filterConditions = [...conditions];

      if (query.cursor) {
        const decoded = decodeOrdersCursor(query.cursor);
        const cursorCond = or(
          lt(marketplaceOffers.updatedAt, decoded.createdAt),
          and(
            eq(marketplaceOffers.updatedAt, decoded.createdAt),
            lt(marketplaceOffers.id, decoded.id),
          ),
        );
        if (cursorCond) {
          conditions.push(cursorCond);
        }
      }

      const [rows, filteredTotalCount] = await Promise.all([
        db
          .select({
            offer: marketplaceOffers,
            integrationName: integrations.name,
            integrationProvider: integrations.provider,
            integrationConfig: integrations.config,
            listing: productListings,
            variant: productVariants,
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
              eq(
                productListings.integrationId,
                marketplaceOffers.integrationId,
              ),
              eq(
                productListings.externalOfferId,
                marketplaceOffers.externalOfferId,
              ),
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
          .where(and(...conditions))
          .orderBy(
            desc(marketplaceOffers.updatedAt),
            desc(marketplaceOffers.id),
          )
          .limit(limit + 1),
        !query.cursor
          ? db
              .select({ count: sql<number>`count(*)::int` })
              .from(marketplaceOffers)
              .leftJoin(
                productListings,
                and(
                  eq(productListings.accountId, marketplaceOffers.accountId),
                  eq(
                    productListings.integrationId,
                    marketplaceOffers.integrationId,
                  ),
                  eq(
                    productListings.externalOfferId,
                    marketplaceOffers.externalOfferId,
                  ),
                ),
              )
              .where(and(...filterConditions))
              .then((res) => res[0]?.count ?? 0)
          : Promise.resolve(undefined),
      ]);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];
      const includePurchaseCost =
        getFeatureFlags().purchaseCost &&
        auth.scopes.includes("analytics:read");
      const bundleVariantIds = includePurchaseCost
        ? pageRows
            .filter((row) => row.variant?.kind === "BUNDLE")
            .map((row) => row.variant?.id)
            .filter((id): id is string => Boolean(id))
        : [];
      const rolledUpBundleCosts =
        bundleVariantIds.length > 0
          ? await loadRolledUpBundleCosts(db, auth.accountId, bundleVariantIds)
          : new Map<string, ResolvedVariantCost>();

      const data: MarketplaceOfferSummary[] = pageRows.map((row) => ({
        id: row.offer.id,
        accountId: row.offer.accountId,
        integrationId: row.offer.integrationId,
        integrationName: row.integrationName,
        integrationProvider: row.integrationProvider,
        externalOfferId: row.offer.externalOfferId,
        externalUrl: resolveMarketplaceOfferUrl(
          row.integrationProvider,
          row.integrationConfig,
          row.offer.externalOfferId,
        ),
        name: row.offer.name,
        externalSku: row.offer.externalSku,
        ean: row.offer.ean,
        priceGross: row.offer.priceGross,
        currency: row.offer.currency,
        availableStock: row.offer.availableStock,
        publicationStatus: row.offer.publicationStatus,
        imageUrl: row.offer.imageUrl,
        lastFetchedAt: row.offer.lastFetchedAt.toISOString(),
        linkedVariant: mapLinkedVariant(
          row.listing,
          row.variant,
          row.productName,
          {
            includePurchaseCost,
            rolledUpBundleCost: row.variant
              ? (rolledUpBundleCosts.get(row.variant.id) ?? null)
              : null,
          },
        ),
      }));

      return {
        data,
        summary: {
          total,
          linked,
          unlinked: Math.max(0, total - linked),
          syncPending,
          syncFailed,
        },
        pageInfo: {
          nextCursor:
            hasMore && lastRow
              ? encodeOrdersCursor(lastRow.offer.updatedAt, lastRow.offer.id)
              : null,
          hasMore,
          limit,
          ...(filteredTotalCount !== undefined
            ? { totalCount: filteredTotalCount }
            : {}),
        },
      };
    },

    async getOfferDetail(
      auth: AuthContext,
      offerId: string,
    ): Promise<MarketplaceOfferDetail> {
      const [row] = await db
        .select({
          offer: marketplaceOffers,
          integrationName: integrations.name,
          integrationProvider: integrations.provider,
          integrationConfig: integrations.config,
          listing: productListings,
          variant: productVariants,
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
            eq(
              productListings.externalOfferId,
              marketplaceOffers.externalOfferId,
            ),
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
            eq(marketplaceOffers.id, offerId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new NotFoundError(`Marketplace offer '${offerId}' not found.`);
      }

      const includePurchaseCost =
        getFeatureFlags().purchaseCost &&
        auth.scopes.includes("analytics:read");
      const rolledUpBundleCosts =
        includePurchaseCost && row.variant?.kind === "BUNDLE"
          ? await loadRolledUpBundleCosts(db, auth.accountId, [row.variant.id])
          : new Map<string, ResolvedVariantCost>();

      return {
        id: row.offer.id,
        accountId: row.offer.accountId,
        integrationId: row.offer.integrationId,
        integrationName: row.integrationName,
        integrationProvider: row.integrationProvider,
        externalOfferId: row.offer.externalOfferId,
        externalUrl: resolveMarketplaceOfferUrl(
          row.integrationProvider,
          row.integrationConfig,
          row.offer.externalOfferId,
        ),
        name: row.offer.name,
        externalSku: row.offer.externalSku,
        ean: row.offer.ean,
        priceGross: row.offer.priceGross,
        currency: row.offer.currency,
        availableStock: row.offer.availableStock,
        publicationStatus: row.offer.publicationStatus,
        imageUrl: row.offer.imageUrl,
        lastFetchedAt: row.offer.lastFetchedAt.toISOString(),
        createdAt: row.offer.createdAt.toISOString(),
        updatedAt: row.offer.updatedAt.toISOString(),
        rawData: row.offer.rawData,
        linkedVariant: mapLinkedVariant(
          row.listing,
          row.variant,
          row.productName,
          {
            includePurchaseCost,
            rolledUpBundleCost: row.variant
              ? (rolledUpBundleCosts.get(row.variant.id) ?? null)
              : null,
          },
        ),
      };
    },

    async syncOffers(
      auth: AuthContext,
      integrationId: string,
    ): Promise<SyncMarketplaceOffersResponse> {
      return db.transaction(async (tx) => {
        const [integration] = await tx
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.accountId, auth.accountId),
              eq(integrations.id, integrationId),
            ),
          )
          .limit(1);

        if (!integration) {
          throw new NotFoundError(`Integration '${integrationId}' not found.`);
        }

        if (
          integration.type !== "MARKETPLACE" ||
          integration.status !== "ACTIVE"
        ) {
          throw new UnprocessableEntityError(
            "Marketplace offer sync requires an ACTIVE MARKETPLACE integration.",
          );
        }

        await recoverStaleSyncRuns(tx, auth.accountId, integrationId);

        const [activeRun] = await tx
          .select()
          .from(marketplaceOfferSyncRuns)
          .where(
            and(
              eq(marketplaceOfferSyncRuns.accountId, auth.accountId),
              eq(marketplaceOfferSyncRuns.integrationId, integrationId),
              inArray(marketplaceOfferSyncRuns.status, ["PENDING", "RUNNING"]),
            ),
          )
          .orderBy(desc(marketplaceOfferSyncRuns.createdAt))
          .limit(1);

        if (activeRun) {
          return toSyncRunDto(activeRun);
        }

        const [createdRun] = await tx
          .insert(marketplaceOfferSyncRuns)
          .values({
            accountId: auth.accountId,
            integrationId,
            status: "PENDING",
          })
          .returning();

        if (!createdRun) {
          throw new Error("Failed to create marketplace offer sync run.");
        }

        await tx.insert(outboxEvents).values({
          accountId: auth.accountId,
          eventType: OUTBOX_WORKFLOW_MAP.syncMarketplaceOffersWorkflow,
          aggregateType: "marketplace_offer_sync_run",
          aggregateId: createdRun.id,
          deduplicationKey: `sync-marketplace-offers:${createdRun.id}`,
          payload: {
            integrationId,
            syncRunId: createdRun.id,
          },
        });

        return toSyncRunDto(createdRun);
      });
    },

    async listSyncRuns(
      auth: AuthContext,
      integrationId: string,
    ): Promise<ListMarketplaceOfferSyncRunsResponse> {
      await recoverStaleSyncRuns(db, auth.accountId, integrationId);

      const rows = await db
        .select()
        .from(marketplaceOfferSyncRuns)
        .where(
          and(
            eq(marketplaceOfferSyncRuns.accountId, auth.accountId),
            eq(marketplaceOfferSyncRuns.integrationId, integrationId),
          ),
        )
        .orderBy(desc(marketplaceOfferSyncRuns.createdAt))
        .limit(10);

      return {
        data: rows.map(toSyncRunDto),
      };
    },

    async getSyncRun(
      auth: AuthContext,
      integrationId: string,
      syncRunId: string,
    ): Promise<MarketplaceOfferSyncRun> {
      await recoverStaleSyncRuns(db, auth.accountId, integrationId);

      const [row] = await db
        .select()
        .from(marketplaceOfferSyncRuns)
        .where(
          and(
            eq(marketplaceOfferSyncRuns.accountId, auth.accountId),
            eq(marketplaceOfferSyncRuns.integrationId, integrationId),
            eq(marketplaceOfferSyncRuns.id, syncRunId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new NotFoundError(
          `Marketplace offer sync run '${syncRunId}' not found.`,
        );
      }

      return toSyncRunDto(row);
    },

    async pairOffer(
      auth: AuthContext,
      offerId: string,
      input: PairMarketplaceOfferRequest,
    ): Promise<{ listingId: string }> {
      try {
        return await db.transaction(async (tx) =>
          pairMarketplaceOfferInTx(tx, {
            accountId: auth.accountId,
            offerId,
            variantId: input.variantId,
            syncStockEnabled: input.syncStockEnabled ?? true,
            initializeLocalStock: input.initializeLocalStock ?? false,
            idempotencyKey: input.idempotencyKey,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          }),
        );
      } catch (err) {
        mapPairingError(err);
      }
    },

    async unpairOffer(auth: AuthContext, offerId: string): Promise<void> {
      try {
        await db.transaction(async (tx) =>
          unpairMarketplaceOfferInTx(tx, {
            accountId: auth.accountId,
            offerId,
          }),
        );
      } catch (err) {
        mapPairingError(err);
      }
    },

    async bulkUnpairOffers(
      auth: AuthContext,
      input: BulkUnpairMarketplaceOffersRequest,
    ): Promise<BulkUnpairMarketplaceOffersResponse> {
      return db.transaction(async (tx) =>
        bulkUnpairMarketplaceOffersInTx(tx, {
          accountId: auth.accountId,
          offerIds: input.offerIds,
        }),
      );
    },

    async bulkPairOffers(
      auth: AuthContext,
      input: BulkPairMarketplaceOffersRequest,
    ): Promise<BulkPairMarketplaceOffersResponse> {
      try {
        return await bulkPairMarketplaceOffers(db, {
          accountId: auth.accountId,
          variantId: input.variantId,
          offerIds: input.offerIds,
          syncStockEnabled: input.syncStockEnabled ?? true,
          initializeLocalStockFromOfferId:
            input.initializeLocalStockFromOfferId,
          idempotencyKey: input.idempotencyKey,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
        });
      } catch (err) {
        mapPairingError(err);
      }
    },

    async autoPairOffers(
      auth: AuthContext,
      input: AutoPairMarketplaceOffersRequest,
    ): Promise<AutoPairMarketplaceOffersResponse> {
      try {
        return await db.transaction(async (tx) =>
          autoPairMarketplaceOffersInTx(tx, {
            accountId: auth.accountId,
            input,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          }),
        );
      } catch (err) {
        mapPairingError(err);
      }
    },

    async previewBulkEditOffers(
      auth: AuthContext,
      input: BulkEditOffersPreviewRequest,
    ): Promise<BulkEditOffersPreviewResponse> {
      return previewBulkEditOffersOperation(db, getFeatureFlags, auth, input);
    },

    async bulkEditOffers(
      auth: AuthContext,
      input: BulkEditOffersRequest,
      idempotencyKey?: string,
    ): Promise<BulkEditOffersResponse> {
      return bulkEditOffersOperation(
        db,
        getFeatureFlags,
        auth,
        input,
        idempotencyKey,
      );
    },
  };
}
