"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  BulkUpdateProductStatusRequest,
  CreateProductListingRequest,
  CreateProductVariantInput,
  StartImportOffersRequest,
  StorageVariantsQuery,
  TriggerInventorySyncRequest,
  UpdateProductRequest,
  UpdateProductVariantRequest,
} from "@openbase/contracts";
import {
  useCreateProductMutation,
  useInfiniteProducts,
  useUpdateListingMutation,
} from "@/hooks/use-catalog-queries";
import {
  bulkUpdateProductStatus,
  createProductListing,
  createProductVariant,
  deleteProduct,
  deleteProductListing,
  deleteProductVariant,
  duplicateProduct,
  getImportRun,
  getProductDetail,
  listStorageVariants,
  startImportOffers,
  triggerInventorySync,
  updateProduct,
  updateProductVariant,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export {
  useCreateProductMutation,
  useInfiniteProducts,
  useUpdateListingMutation,
};

const initialVariantsCursor: string | undefined = undefined;

export function useInfiniteStorageVariants(
  filters: StorageVariantsQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.products.variants(filters),
    enabled,
    initialPageParam: initialVariantsCursor,
    queryFn: ({ pageParam, signal }) =>
      listStorageVariants(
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

export function useProductDetail(productId: string | null) {
  return useQuery({
    queryKey: queryKeys.products.detail(productId ?? ""),
    queryFn: ({ signal }) => {
      if (!productId) {
        throw new Error("Product ID is required.");
      }
      return getProductDetail(productId, signal);
    },
    enabled: Boolean(productId),
  });
}

export function useUpdateProductMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateProductRequest) =>
      updateProduct(productId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export function useCreateVariantMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateProductVariantInput) =>
      createProductVariant(productId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useUpdateVariantMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      variantId,
      payload,
    }: {
      variantId: string;
      payload: UpdateProductVariantRequest;
    }) => updateProductVariant(productId, variantId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useDeleteVariantMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input:
        | string
        | { readonly variantId: string; readonly unlinkListings?: boolean },
    ) => {
      const variantId = typeof input === "string" ? input : input.variantId;
      const unlinkListings =
        typeof input === "string" ? undefined : input.unlinkListings;
      return deleteProductVariant(productId, variantId, { unlinkListings });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useDuplicateProductMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (productId: string) => duplicateProduct(productId),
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

export function useDeleteProductMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input:
        | string
        | { readonly productId: string; readonly unlinkListings?: boolean },
    ) => {
      const productId = typeof input === "string" ? input : input.productId;
      const unlinkListings =
        typeof input === "string" ? undefined : input.unlinkListings;
      return deleteProduct(productId, { unlinkListings });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useBulkUpdateProductStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: BulkUpdateProductStatusRequest) => {
      const chunkSize = 500;
      let updatedCount = 0;
      for (let i = 0; i < payload.productIds.length; i += chunkSize) {
        const chunk = payload.productIds.slice(i, i + chunkSize);
        const res = await bulkUpdateProductStatus({
          productIds: chunk,
          status: payload.status,
        });
        updatedCount += res.updatedCount;
      }
      return { updatedCount };
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
    },
  });
}

export function useCreateListingMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      variantId,
      payload,
    }: {
      variantId: string;
      payload: CreateProductListingRequest;
    }) => createProductListing(variantId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useDeleteListingMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      variantId,
      listingId,
    }: {
      variantId: string;
      listingId: string;
    }) => deleteProductListing(variantId, listingId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
    },
  });
}

export function useTriggerInventorySyncMutation() {
  return useMutation({
    mutationFn: (payload: TriggerInventorySyncRequest) =>
      triggerInventorySync(payload),
  });
}

export function useStartImportOffersMutation() {
  return useMutation({
    mutationFn: ({
      integrationId,
      payload,
      idempotencyKey,
    }: {
      integrationId: string;
      payload: StartImportOffersRequest;
      idempotencyKey: string;
    }) => startImportOffers(integrationId, payload, idempotencyKey),
  });
}

export function useImportRunQuery(
  integrationId: string | null,
  runId: string | null,
) {
  return useQuery({
    queryKey: queryKeys.products.importRun(integrationId ?? "", runId ?? ""),
    queryFn: ({ signal }) => {
      if (!integrationId || !runId) {
        throw new Error("integrationId and runId are required.");
      }
      return getImportRun(integrationId, runId, signal);
    },
    enabled: Boolean(integrationId && runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "PENDING" || status === "RUNNING") {
        return 2000;
      }
      return false;
    },
  });
}
