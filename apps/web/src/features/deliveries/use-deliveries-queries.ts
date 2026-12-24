"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  CreateDeliveryRequest,
  DeliveriesQuery,
  DeliveryPrefillQuery,
  ReceiveDeliveryRequest,
  UpdateDeliveryRequest,
} from "@openbase/contracts";
import {
  createDelivery,
  deleteDelivery,
  getDelivery,
  listDeliveries,
  listDeliverySuppliers,
  prefillDeliveryVariants,
  receiveDelivery,
  updateDelivery,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const initialCursor: string | undefined = undefined;

export function useInfiniteDeliveries(
  filters: DeliveriesQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.deliveries.list(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listDeliveries(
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
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useDeliverySuppliersQuery() {
  return useQuery({
    queryKey: queryKeys.deliveries.suppliers(),
    queryFn: ({ signal }) => listDeliverySuppliers(signal),
    staleTime: 60_000,
  });
}

export function useDeliveryPrefillQuery(query: DeliveryPrefillQuery) {
  const hasIds = Boolean(query.productIds?.trim() || query.variantIds?.trim());
  return useQuery({
    queryKey: queryKeys.deliveries.prefill(query),
    queryFn: ({ signal }) => prefillDeliveryVariants(query, signal),
    enabled: hasIds,
    staleTime: 30_000,
  });
}

export function useDeliveryDetailQuery(deliveryId: string) {
  return useQuery({
    queryKey: queryKeys.deliveries.detail(deliveryId),
    queryFn: ({ signal }) => getDelivery(deliveryId, signal),
  });
}

function invalidateAfterDeliveryChange(
  queryClient: ReturnType<typeof useQueryClient>,
  deliveryId?: string,
) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.deliveries.all() });
  if (deliveryId) {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.deliveries.detail(deliveryId),
    });
  }
  void queryClient.invalidateQueries({ queryKey: queryKeys.products.all() });
  void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all() });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.marketplaceOffers.all(),
  });
}

export function useCreateDeliveryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      payload,
      idempotencyKey,
    }: {
      payload: CreateDeliveryRequest;
      idempotencyKey: string;
    }) => createDelivery(payload, idempotencyKey),
    onSuccess: (created) => {
      invalidateAfterDeliveryChange(queryClient, created.id);
    },
  });
}

export function useUpdateDeliveryMutation(deliveryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateDeliveryRequest) =>
      updateDelivery(deliveryId, payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(
        queryKeys.deliveries.detail(deliveryId),
        updated,
      );
      invalidateAfterDeliveryChange(queryClient, deliveryId);
    },
  });
}

export function useReceiveDeliveryMutation(deliveryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      payload,
      idempotencyKey,
    }: {
      payload: ReceiveDeliveryRequest;
      idempotencyKey: string;
    }) => receiveDelivery(deliveryId, payload, idempotencyKey),
    onSuccess: (received) => {
      queryClient.setQueryData(
        queryKeys.deliveries.detail(deliveryId),
        received,
      );
      invalidateAfterDeliveryChange(queryClient, deliveryId);
    },
  });
}

export function useDeleteDeliveryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (deliveryId: string) => deleteDelivery(deliveryId),
    onSuccess: (_result, deliveryId) => {
      invalidateAfterDeliveryChange(queryClient, deliveryId);
    },
  });
}
