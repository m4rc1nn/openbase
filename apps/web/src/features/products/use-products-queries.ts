"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  BulkUpdateProductStatusRequest,
  CreateProductListingRequest,
  CreateProductRequest,
  CreateProductVariantInput,
  ProductListQuery,
  StartImportOffersRequest,
  TriggerInventorySyncRequest,
  UpdateProductListingRequest,
  UpdateProductRequest,
  UpdateProductVariantRequest,
} from "@openbase/contracts";
import {
  bulkUpdateProductStatus,
  createProduct,
  createProductListing,
  createProductVariant,
  deleteProduct,
  deleteProductListing,
  deleteProductVariant,
  duplicateProduct,
  getImportRun,
  getProductDetail,
  listProducts,
  startImportOffers,
  triggerInventorySync,
  updateProduct,
  updateProductListing,
  updateProductVariant,
} from "@/lib/api";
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
    mutationFn: (variantId: string) =>
      deleteProductVariant(productId, variantId),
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
    mutationFn: (productId: string) => deleteProduct(productId),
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

export function useBulkUpdateProductStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: BulkUpdateProductStatusRequest) =>
      bulkUpdateProductStatus(payload),
    onSuccess: () => {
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
