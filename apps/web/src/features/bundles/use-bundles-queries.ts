"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateSetFromOfferRequest,
  SetBundleComponentsRequest,
} from "@openbase/contracts";
import { createSetFromOffer, updateBundleComponents } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function useUpdateBundleComponentsMutation(productId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      variantId,
      payload,
    }: {
      variantId: string;
      payload: SetBundleComponentsRequest;
    }) => updateBundleComponents(variantId, payload),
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

export function useCreateSetFromOfferMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateSetFromOfferRequest) =>
      createSetFromOffer(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}
