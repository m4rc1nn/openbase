"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  AutoPairMarketplaceOffersRequest,
  MarketplaceOffersQuery,
  PairMarketplaceOfferRequest,
} from "@openbase/contracts";
import {
  autoPairMarketplaceOffers,
  listMarketplaceOffers,
  pairMarketplaceOffer,
  syncMarketplaceOffers,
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

export function useSyncMarketplaceOffersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (integrationId: string) => syncMarketplaceOffers(integrationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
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
