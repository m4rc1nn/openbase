import {
  and,
  autoPairMarketplaceOffersInTx,
  desc,
  eq,
  ilike,
  integrations,
  isNotNull,
  isNull,
  lt,
  marketplaceOffers,
  or,
  outboxEvents,
  PairingDomainError,
  pairMarketplaceOfferInTx,
  productListings,
  products,
  productVariants,
  sql,
  unpairMarketplaceOfferInTx,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  OfferLinkFilter,
  OUTBOX_WORKFLOW_MAP,
  type AutoPairMarketplaceOffersRequest,
  type AutoPairMarketplaceOffersResponse,
  type ListMarketplaceOffersResponse,
  type MarketplaceOffersQuery,
  type MarketplaceOfferSummary,
  type PairMarketplaceOfferRequest,
  type SyncMarketplaceOffersResponse,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import { decodeOrdersCursor, encodeOrdersCursor } from "./orders.service";

export interface MarketplaceOffersService {
  listOffers(
    auth: AuthContext,
    query: MarketplaceOffersQuery,
  ): Promise<ListMarketplaceOffersResponse>;
  syncOffers(
    auth: AuthContext,
    integrationId: string,
  ): Promise<SyncMarketplaceOffersResponse>;
  pairOffer(
    auth: AuthContext,
    offerId: string,
    input: PairMarketplaceOfferRequest,
  ): Promise<{ listingId: string }>;
  unpairOffer(auth: AuthContext, offerId: string): Promise<void>;
  autoPairOffers(
    auth: AuthContext,
    input: AutoPairMarketplaceOffersRequest,
  ): Promise<AutoPairMarketplaceOffersResponse>;
}

function mapPairingError(err: unknown): never {
  if (err instanceof PairingDomainError) {
    switch (err.code) {
      case "OFFER_NOT_FOUND":
      case "VARIANT_NOT_FOUND":
      case "LISTING_NOT_FOUND":
        throw new NotFoundError(err.message);
      case "INTEGRATION_NOT_ACTIVE":
        throw new UnprocessableEntityError(err.message);
    }
  }
  throw err;
}

export function createDrizzleMarketplaceOffersService(
  db: DbClient,
): MarketplaceOffersService {
  return {
    async listOffers(
      auth: AuthContext,
      query: MarketplaceOffersQuery,
    ): Promise<ListMarketplaceOffersResponse> {
      const limit = query.limit ?? 50;
      const baseConditions: SQL[] = [
        eq(marketplaceOffers.accountId, auth.accountId),
      ];

      if (query.integrationId) {
        baseConditions.push(
          eq(marketplaceOffers.integrationId, query.integrationId),
        );
      }

      const [counts] = await db
        .select({
          total: sql<number>`count(*)::int`,
          linked: sql<number>`count(${productListings.id})::int`,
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

      const conditions: SQL[] = [...baseConditions];

      if (query.linkStatus === OfferLinkFilter.LINKED) {
        conditions.push(isNotNull(productListings.id));
      } else if (query.linkStatus === OfferLinkFilter.UNLINKED) {
        conditions.push(isNull(productListings.id));
      }

      if (query.search) {
        const pattern = `%${query.search}%`;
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

      const rows = await db
        .select({
          offer: marketplaceOffers,
          integrationName: integrations.name,
          integrationProvider: integrations.provider,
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
        .where(and(...conditions))
        .orderBy(desc(marketplaceOffers.updatedAt), desc(marketplaceOffers.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];

      const data: MarketplaceOfferSummary[] = pageRows.map((row) => ({
        id: row.offer.id,
        accountId: row.offer.accountId,
        integrationId: row.offer.integrationId,
        integrationName: row.integrationName,
        integrationProvider: row.integrationProvider,
        externalOfferId: row.offer.externalOfferId,
        name: row.offer.name,
        externalSku: row.offer.externalSku,
        ean: row.offer.ean,
        priceGross: row.offer.priceGross,
        currency: row.offer.currency,
        availableStock: row.offer.availableStock,
        publicationStatus: row.offer.publicationStatus,
        lastFetchedAt: row.offer.lastFetchedAt.toISOString(),
        linkedVariant:
          row.listing && row.variant
            ? {
                listingId: row.listing.id,
                variantId: row.variant.id,
                productId: row.variant.productId,
                productName: row.productName ?? row.variant.name,
                variantName: row.variant.name,
                sku: row.variant.sku,
                ean: row.variant.ean,
                syncStockEnabled: row.listing.syncStockEnabled,
                lastSyncedStock: row.listing.lastSyncedStock,
                lastSyncedVersion: row.listing.lastSyncedVersion,
              }
            : null,
      }));

      return {
        data,
        summary: {
          total,
          linked,
          unlinked: Math.max(0, total - linked),
        },
        pageInfo: {
          nextCursor:
            hasMore && lastRow
              ? encodeOrdersCursor(lastRow.offer.updatedAt, lastRow.offer.id)
              : null,
          hasMore,
          limit,
        },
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

        const now = new Date();
        const [outbox] = await tx
          .insert(outboxEvents)
          .values({
            accountId: auth.accountId,
            eventType: OUTBOX_WORKFLOW_MAP.syncMarketplaceOffersWorkflow,
            aggregateType: "integration",
            aggregateId: integrationId,
            deduplicationKey: `sync-marketplace-offers:${integrationId}:${now.getTime()}`,
            payload: {
              integrationId,
            },
          })
          .returning({ id: outboxEvents.id });

        if (!outbox) {
          throw new Error("Failed to enqueue marketplace offer sync.");
        }

        return {
          integrationId,
          outboxEventId: outbox.id,
          status: "ENQUEUED",
        };
      });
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

    async autoPairOffers(
      auth: AuthContext,
      input: AutoPairMarketplaceOffersRequest,
    ): Promise<AutoPairMarketplaceOffersResponse> {
      return db.transaction(async (tx) =>
        autoPairMarketplaceOffersInTx(tx, {
          accountId: auth.accountId,
          input,
        }),
      );
    },
  };
}
