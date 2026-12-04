"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  MarketplaceOfferSyncRunStatus,
  type AutoPairMarketplaceOffersRequest,
  type BulkPairMarketplaceOffersRequest,
  type BulkUnpairMarketplaceOffersRequest,
  type MarketplaceOffersQuery,
  type PairMarketplaceOfferRequest,
} from "@openbase/contracts";
import {
  autoPairMarketplaceOffers,
  bulkPairMarketplaceOffers,
  bulkUnpairMarketplaceOffers,
  getMarketplaceOfferDetail,
  getMarketplaceOfferSyncRun,
  listMarketplaceOffers,
  listMarketplaceOfferSyncRuns,
  pairMarketplaceOffer,
  syncMarketplaceOffers,
  triggerInventorySync,
  unpairMarketplaceOffer,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const initialCursor: string | undefined = undefined;

export function useInfiniteMarketplaceOffers(filters: MarketplaceOffersQuery) {
  return useInfiniteQuery({
    queryKey: queryKeys.marketplaceOffers.list(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listMarketplaceOffers(
        {
          ...filters,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasMore
        ? (lastPage.pageInfo.nextCursor ?? undefined)
        : undefined,
  });
}

export function useMarketplaceOfferDetail(offerId: string | null) {
  return useQuery({
    queryKey: queryKeys.marketplaceOffers.detail(offerId ?? ""),
    queryFn: ({ signal }) => getMarketplaceOfferDetail(offerId ?? "", signal),
    enabled: Boolean(offerId),
  });
}

export function useMarketplaceOfferSyncRuns(integrationId: string | null) {
  return useQuery({
    queryKey: queryKeys.marketplaceOffers.syncRuns(integrationId ?? ""),
    queryFn: ({ signal }) =>
      listMarketplaceOfferSyncRuns(integrationId ?? "", signal),
    enabled: Boolean(integrationId),
  });
}

export function useMarketplaceOfferSyncRun(
  integrationId: string | null,
  syncRunId: string | null,
) {
  return useQuery({
    queryKey: queryKeys.marketplaceOffers.syncRun(
      integrationId ?? "",
      syncRunId ?? "",
    ),
    queryFn: ({ signal }) =>
      getMarketplaceOfferSyncRun(integrationId ?? "", syncRunId ?? "", signal),
    enabled: Boolean(integrationId && syncRunId),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (
        data?.status === MarketplaceOfferSyncRunStatus.COMPLETED ||
        data?.status === MarketplaceOfferSyncRunStatus.FAILED
      ) {
        return false;
      }
      if (data?.createdAt) {
        const ageMs = Date.now() - new Date(data.createdAt).getTime();
        if (Number.isFinite(ageMs) && ageMs <= 10_000) {
          return 750;
        }
      }
      return 2000;
    },
  });
}

export function useSyncMarketplaceOffersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (integrationId: string) => syncMarketplaceOffers(integrationId),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.syncRuns(run.integrationId),
      });
    },
  });
}

export function usePairMarketplaceOfferMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      offerId,
      payload,
    }: {
      offerId: string;
      payload: PairMarketplaceOfferRequest;
    }) => pairMarketplaceOffer(offerId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export function useUnpairMarketplaceOfferMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offerId: string) => unpairMarketplaceOffer(offerId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export function useBulkUnpairMarketplaceOffersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: BulkUnpairMarketplaceOffersRequest) =>
      bulkUnpairMarketplaceOffers(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export function useBulkPairMarketplaceOffersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: BulkPairMarketplaceOffersRequest) =>
      bulkPairMarketplaceOffers(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export function useAutoPairMarketplaceOffersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: AutoPairMarketplaceOffersRequest) =>
      autoPairMarketplaceOffers(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export interface SyncListingTarget {
  readonly integrationId: string;
  readonly listingId: string;
}

/**
 * Triggers listing-level outbound stock synchronization grouped by integrationId,
 * strictly targeting only the specified listingIds (never unrelated listings
 * sharing the same variant).
 */
export function useSyncSelectedListingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (targets: readonly SyncListingTarget[]) => {
      const byIntegration = new Map<string, string[]>();
      for (const target of targets) {
        const list = byIntegration.get(target.integrationId) ?? [];
        if (!list.includes(target.listingId)) {
          list.push(target.listingId);
        }
        byIntegration.set(target.integrationId, list);
      }

      let enqueuedListings = 0;
      for (const [integrationId, listingIds] of byIntegration.entries()) {
        const res = await triggerInventorySync({ integrationId, listingIds });
        enqueuedListings += res.enqueuedListings;
      }

      return { enqueuedListings };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}
