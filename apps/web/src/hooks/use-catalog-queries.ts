"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  ProductListQuery,
  UpdateProductListingRequest,
} from "@openbase/contracts";
import { listProducts, updateProductListing } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const initialCursor: string | undefined = undefined;

export function useInfiniteProducts(filters: ProductListQuery) {
  return useInfiniteQuery({
    queryKey: queryKeys.products.list(filters),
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
