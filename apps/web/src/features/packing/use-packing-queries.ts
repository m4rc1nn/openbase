"use client";

import { useCallback, useMemo } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  OrderStatus,
  type CancelShipmentResponse,
  type DispatchShipmentRequest,
  type DispatchShipmentResponse,
} from "@openbase/contracts";
import {
  useIntegrationSummariesQuery,
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
} from "@/hooks/use-order-queries";
import {
  cancelOrderShipment,
  dispatchShipment,
  getShipmentDispatchStatus,
  getWzaDeliveryProposals,
  listOrders,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { mergePackableOrders } from "./packing-state";

export const PACKABLE_QUEUE_LIMIT = 50;
const DISPATCH_POLL_INTERVAL_MS = 2000;
export const SHIPMENT_AWAIT_TIMEOUT_MS = 60_000;

export {
  useIntegrationSummariesQuery,
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
};

export function usePackableOrdersQuery(search?: string) {
  const paidQuery = useInfiniteQuery({
    queryKey: queryKeys.orders.list({
      status: OrderStatus.PAID,
      limit: PACKABLE_QUEUE_LIMIT,
      ...(search ? { search } : {}),
    }),
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listOrders(
        {
          status: OrderStatus.PAID,
          limit: PACKABLE_QUEUE_LIMIT,
          ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
          ...(search ? { search } : {}),
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.pageInfo.nextCursor ?? undefined,
  });

  const packedQuery = useInfiniteQuery({
    queryKey: queryKeys.orders.list({
      status: OrderStatus.PACKED,
      limit: PACKABLE_QUEUE_LIMIT,
      ...(search ? { search } : {}),
    }),
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listOrders(
        {
          status: OrderStatus.PACKED,
          limit: PACKABLE_QUEUE_LIMIT,
          ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
          ...(search ? { search } : {}),
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.pageInfo.nextCursor ?? undefined,
  });

  const paidOrders = useMemo(
    () => paidQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [paidQuery.data],
  );
  const packedOrders = useMemo(
    () => packedQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [packedQuery.data],
  );
  const orders = useMemo(
    () => mergePackableOrders(paidOrders, packedOrders),
    [paidOrders, packedOrders],
  );

  const {
    refetch: refetchPaid,
    fetchNextPage: fetchNextPaid,
    hasNextPage: hasNextPaid,
  } = paidQuery;
  const {
    refetch: refetchPacked,
    fetchNextPage: fetchNextPacked,
    hasNextPage: hasNextPacked,
  } = packedQuery;

  const refetch = useCallback(
    () => Promise.all([refetchPaid(), refetchPacked()]),
    [refetchPaid, refetchPacked],
  );

  const loadMore = useCallback(
    () =>
      Promise.all([
        hasNextPaid ? fetchNextPaid() : undefined,
        hasNextPacked ? fetchNextPacked() : undefined,
      ]),
    [fetchNextPacked, fetchNextPaid, hasNextPacked, hasNextPaid],
  );

  return {
    orders,
    isPending: paidQuery.isPending || packedQuery.isPending,
    isFetching: paidQuery.isFetching || packedQuery.isFetching,
    hasMore: Boolean(hasNextPaid || hasNextPacked),
    isFetchingNextPage:
      paidQuery.isFetchingNextPage || packedQuery.isFetchingNextPage,
    error: paidQuery.error ?? packedQuery.error,
    refetch,
    loadMore,
  };
}

export interface DispatchShipmentVariables {
  readonly payload: DispatchShipmentRequest;
  readonly idempotencyKey: string;
}

export function useDispatchShipmentMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    DispatchShipmentResponse,
    Error,
    DispatchShipmentVariables
  >({
    mutationFn: ({ payload, idempotencyKey }) =>
      dispatchShipment(payload, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.shipments.all(),
      });
    },
  });
}

export function useShipmentDispatchStatusQuery(dispatchId: string | null) {
  return useQuery({
    queryKey: queryKeys.shipments.dispatch(dispatchId ?? "__none__"),
    queryFn: ({ signal }) => {
      if (!dispatchId) {
        throw new Error("Dispatch ID is required.");
      }
      return getShipmentDispatchStatus(dispatchId, signal);
    },
    enabled: Boolean(dispatchId),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) {
        return DISPATCH_POLL_INTERVAL_MS;
      }
      if (data.status === "FAILED") {
        return false;
      }
      if (data.status === "PROCESSED") {
        if (data.shipment !== null) {
          return false;
        }
        const processedMs = data.processedAt
          ? new Date(data.processedAt).getTime()
          : Number.NaN;
        if (
          Number.isFinite(processedMs) &&
          Date.now() - processedMs >= SHIPMENT_AWAIT_TIMEOUT_MS
        ) {
          return false;
        }
      }
      return DISPATCH_POLL_INTERVAL_MS;
    },
  });
}

export function useWzaDeliveryProposalsQuery(
  orderId: string,
  courierIntegrationId: string | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: queryKeys.shipments.wzaProposals(orderId, courierIntegrationId),
    queryFn: ({ signal }) =>
      getWzaDeliveryProposals(orderId, courierIntegrationId, signal),
    enabled: Boolean(orderId) && enabled,
    retry: false,
  });
}

export function useCancelOrderShipmentMutation() {
  const queryClient = useQueryClient();

  return useMutation<CancelShipmentResponse, Error, string>({
    mutationFn: (orderId) => cancelOrderShipment(orderId),
    onSuccess: (_data, orderId) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.orders.detail(orderId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.orders.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.shipments.all(),
      });
    },
  });
}
