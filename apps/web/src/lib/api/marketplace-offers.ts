import type {
  AutoPairMarketplaceOffersRequest,
  AutoPairMarketplaceOffersResponse,
  ListMarketplaceOffersResponse,
  MarketplaceOffersQuery,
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
      search: query.search,
    },
    signal,
  });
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
