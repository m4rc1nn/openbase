import type {
  AutoPairMarketplaceOffersRequest,
  AutoPairMarketplaceOffersResponse,
  BulkPairMarketplaceOffersRequest,
  BulkPairMarketplaceOffersResponse,
  BulkUnpairMarketplaceOffersRequest,
  BulkUnpairMarketplaceOffersResponse,
  ListMarketplaceOffersResponse,
  ListMarketplaceOfferSyncRunsResponse,
  MarketplaceOfferDetail,
  MarketplaceOffersQuery,
  MarketplaceOfferSyncRun,
  PairMarketplaceOfferRequest,
  SyncMarketplaceOffersResponse,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listMarketplaceOffers(
  query: MarketplaceOffersQuery = {},
  signal?: AbortSignal,
): Promise<ListMarketplaceOffersResponse> {
  return apiRequest<ListMarketplaceOffersResponse>("/v1/marketplace-offers", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      integrationId: query.integrationId,
      linkStatus: query.linkStatus,
      syncStatus: query.syncStatus,
      publicationStatus: query.publicationStatus,
      search: query.search,
    },
    signal,
  });
}

export function getMarketplaceOfferDetail(
  offerId: string,
  signal?: AbortSignal,
): Promise<MarketplaceOfferDetail> {
  return apiRequest<MarketplaceOfferDetail>(
    `/v1/marketplace-offers/${encodeURIComponent(offerId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function syncMarketplaceOffers(
  integrationId: string,
): Promise<SyncMarketplaceOffersResponse> {
  return apiRequest<SyncMarketplaceOffersResponse>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/marketplace-offers/sync`,
    {
      method: "POST",
    },
  );
}

export function listMarketplaceOfferSyncRuns(
  integrationId: string,
  signal?: AbortSignal,
): Promise<ListMarketplaceOfferSyncRunsResponse> {
  return apiRequest<ListMarketplaceOfferSyncRunsResponse>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/marketplace-offers/sync`,
    {
      method: "GET",
      signal,
    },
  );
}

export function getMarketplaceOfferSyncRun(
  integrationId: string,
  syncId: string,
  signal?: AbortSignal,
): Promise<MarketplaceOfferSyncRun> {
  return apiRequest<MarketplaceOfferSyncRun>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/marketplace-offers/sync/${encodeURIComponent(syncId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function autoPairMarketplaceOffers(
  payload: AutoPairMarketplaceOffersRequest,
): Promise<AutoPairMarketplaceOffersResponse> {
  return apiRequest<AutoPairMarketplaceOffersResponse>(
    "/v1/marketplace-offers/auto-pair",
    {
      method: "POST",
      body: payload,
    },
  );
}

export function pairMarketplaceOffer(
  offerId: string,
  payload: PairMarketplaceOfferRequest,
): Promise<{ listingId: string }> {
  return apiRequest<{ listingId: string }>(
    `/v1/marketplace-offers/${encodeURIComponent(offerId)}/pair`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export function unpairMarketplaceOffer(offerId: string): Promise<void> {
  return apiRequest(
    `/v1/marketplace-offers/${encodeURIComponent(offerId)}/pair`,
    {
      method: "DELETE",
      parseAs: "void",
    },
  );
}

export function bulkUnpairMarketplaceOffers(
  payload: BulkUnpairMarketplaceOffersRequest,
): Promise<BulkUnpairMarketplaceOffersResponse> {
  return apiRequest<BulkUnpairMarketplaceOffersResponse>(
    "/v1/marketplace-offers/bulk-unpair",
    {
      method: "POST",
      body: payload,
    },
  );
}

export function bulkPairMarketplaceOffers(
  payload: BulkPairMarketplaceOffersRequest,
): Promise<BulkPairMarketplaceOffersResponse> {
  return apiRequest<BulkPairMarketplaceOffersResponse>(
    "/v1/marketplace-offers/bulk-pair",
    {
      method: "POST",
      body: payload,
    },
  );
}
