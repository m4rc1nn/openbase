"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  OrderStatus,
  type DispatchShipmentRequest,
  type DispatchShipmentResponse,
} from "@openbase/contracts";
import {
  useIntegrationsListQuery,
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
} from "@/hooks/use-order-queries";
import {
  dispatchShipment,
  getShipmentDispatchStatus,
  listOrders,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { mergePackableOrders } from "./packing-state";

export const PACKABLE_QUEUE_LIMIT = 50;
const DISPATCH_POLL_INTERVAL_MS = 2000;
const SHIPMENT_AWAIT_TIMEOUT_MS = 60_000;

export {
  useIntegrationsListQuery,
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
};

export function usePackableOrdersQuery(search?: string) {
  const paidQuery = useQuery({
    queryKey: queryKeys.orders.list({
      status: OrderStatus.PAID,
      limit: PACKABLE_QUEUE_LIMIT,
      ...(search ? { search } : {}),
    }),
    queryFn: ({ signal }) =>
      listOrders(
        {
          status: OrderStatus.PAID,
          limit: PACKABLE_QUEUE_LIMIT,
          ...(search ? { search } : {}),
        },
        signal,
      ),
  });

  const packedQuery = useQuery({
    queryKey: queryKeys.orders.list({
      status: OrderStatus.PACKED,
      limit: PACKABLE_QUEUE_LIMIT,
      ...(search ? { search } : {}),
    }),
    queryFn: ({ signal }) =>
      listOrders(
        {
          status: OrderStatus.PACKED,
          limit: PACKABLE_QUEUE_LIMIT,
          ...(search ? { search } : {}),
        },
        signal,
      ),
  });

  const orders = mergePackableOrders(
    paidQuery.data?.data ?? [],
    packedQuery.data?.data ?? [],
  );

  return {
    orders,
    isPending: paidQuery.isPending || packedQuery.isPending,
    isFetching: paidQuery.isFetching || packedQuery.isFetching,
    error: paidQuery.error ?? packedQuery.error,
    refetch: () => Promise.all([paidQuery.refetch(), packedQuery.refetch()]),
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
