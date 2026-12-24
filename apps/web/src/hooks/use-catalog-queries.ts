"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  BulkPairMarketplaceOffersRequest,
  CreateProductRequest,
  MarketplaceOffersQuery,
  ProductListQuery,
  UpdateProductListingRequest,
} from "@openbase/contracts";
import {
  bulkPairMarketplaceOffers,
  createProduct,
  listMarketplaceOffers,
  listProducts,
  updateProductListing,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const initialCursor: string | undefined = undefined;

export function useInfiniteProducts(
  filters: ProductListQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.products.list(filters),
    enabled,
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listProducts(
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
    placeholderData: keepPreviousData,
  });
}

export function useUpdateListingMutation(productId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      variantId,
      listingId,
      payload,
    }: {
      variantId: string;
      listingId: string;
      payload: UpdateProductListingRequest;
    }) => updateProductListing(variantId, listingId, payload),
    onSuccess: () => {
      if (productId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.products.detail(productId),
        });
      }
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useCreateProductMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateProductRequest) => createProduct(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
    },
  });
}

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
    placeholderData: keepPreviousData,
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
