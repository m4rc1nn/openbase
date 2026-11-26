"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query";
import type {
  BatchUpdateOrderStatus,
  ListOrdersResponse,
  OrderDetailResponse,
  OrderSummary,
  UpdateOrderStatusRequest,
} from "@openbase/contracts";
import {
  batchUpdateOrderStatus,
  getOrderDetail,
  listIntegrations,
  listOrders,
  updateOrderStatus,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import type { OrdersUrlFilters } from "./filters";

export const ORDERS_PAGE_SIZE = 50;

export function useOrdersInfiniteQuery(filters: OrdersUrlFilters) {
  return useInfiniteQuery({
    queryKey: queryKeys.orders.list(filters),
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listOrders(
        {
          ...filters,
          limit: ORDERS_PAGE_SIZE,
          ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.pageInfo.nextCursor ?? undefined,
  });
}

export function useOrderDetailQuery(orderId: string | null) {
  return useQuery({
    queryKey: queryKeys.orders.detail(orderId ?? "__none__"),
    queryFn: ({ signal }) => {
      if (!orderId) {
        throw new Error("Order ID is required.");
      }
      return getOrderDetail(orderId, signal);
    },
    enabled: Boolean(orderId),
  });
}

export function useIntegrationsFilterQuery() {
  return useQuery({
    queryKey: queryKeys.integrations.list(),
    queryFn: ({ signal }) => listIntegrations(signal),
    staleTime: 60_000,
    retry: false,
  });
}

interface UpdateOrderStatusVariables {
  readonly orderId: string;
  readonly payload: UpdateOrderStatusRequest;
}

interface UpdateOrderStatusContext {
  readonly previousLists: Array<
    readonly [QueryKey, InfiniteData<ListOrdersResponse> | undefined]
  >;
  readonly previousDetail: OrderDetailResponse | undefined;
}

export function useUpdateOrderStatusMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    OrderSummary,
    Error,
    UpdateOrderStatusVariables,
    UpdateOrderStatusContext
  >({
    mutationFn: ({ orderId, payload }) => updateOrderStatus(orderId, payload),
    onMutate: async ({ orderId, payload }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.orders.all() });

      const previousLists = queryClient.getQueriesData<
        InfiniteData<ListOrdersResponse>
      >({
        queryKey: ["orders", "list"],
      });
      const detailKey = queryKeys.orders.detail(orderId);
      const previousDetail =
        queryClient.getQueryData<OrderDetailResponse>(detailKey);

      queryClient.setQueriesData<InfiniteData<ListOrdersResponse>>(
        { queryKey: ["orders", "list"] },
        (existing) => {
          if (!existing) {
            return existing;
          }
          return {
            ...existing,
            pages: existing.pages.map((page) => ({
              ...page,
              data: page.data.map((order) =>
                order.id === orderId
                  ? { ...order, status: payload.status }
                  : order,
              ),
            })),
          };
        },
      );

      if (previousDetail) {
        queryClient.setQueryData<OrderDetailResponse>(detailKey, {
          ...previousDetail,
          order: {
            ...previousDetail.order,
            status: payload.status,
          },
        });
      }

      return { previousLists, previousDetail };
    },
    onError: (_error, variables, context) => {
      if (!context) {
        return;
      }
      for (const [key, snapshot] of context.previousLists) {
        queryClient.setQueryData(key, snapshot);
      }
      if (context.previousDetail !== undefined) {
        queryClient.setQueryData(
          queryKeys.orders.detail(variables.orderId),
          context.previousDetail,
        );
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all() });
    },
  });
}

export function useBatchUpdateOrderStatusMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: BatchUpdateOrderStatus) =>
      batchUpdateOrderStatus(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all() });
    },
  });
}
