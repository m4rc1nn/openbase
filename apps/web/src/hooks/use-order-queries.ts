"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query";
import {
  OrderStatus,
  type ListOrdersResponse,
  type OrderDetailResponse,
  type OrderSummary,
  type UpdateOrderStatusRequest,
} from "@openbase/contracts";
import {
  getOrderDetail,
  listIntegrations,
  listIntegrationSummaries,
  updateOrderStatus,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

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
    refetchInterval: (query) => {
      const status = query.state.data?.order.status;
      if (
        status === OrderStatus.DELIVERED ||
        status === OrderStatus.CANCELLED ||
        status === OrderStatus.RETURNED
      ) {
        return false;
      }
      return 30_000;
    },
  });
}

export function useIntegrationsListQuery() {
  return useQuery({
    queryKey: queryKeys.integrations.list(),
    queryFn: ({ signal }) => listIntegrations(signal),
    staleTime: 60_000,
    retry: false,
  });
}

export function useIntegrationSummariesQuery() {
  return useQuery({
    queryKey: queryKeys.integrations.summaries(),
    queryFn: ({ signal }) => listIntegrationSummaries(signal),
    staleTime: 60_000,
    retry: false,
  });
}

export interface UpdateOrderStatusVariables {
  readonly orderId: string;
  readonly payload: UpdateOrderStatusRequest;
}

type CachedOrderListData =
  InfiniteData<ListOrdersResponse> | ListOrdersResponse;

function isInfiniteOrderListData(
  value: CachedOrderListData,
): value is InfiniteData<ListOrdersResponse> {
  return "pages" in value && Array.isArray(value.pages);
}

interface UpdateOrderStatusContext {
  readonly previousLists: Array<
    readonly [QueryKey, CachedOrderListData | undefined]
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

      const previousLists = queryClient.getQueriesData<CachedOrderListData>({
        queryKey: ["orders", "list"],
      });
      const detailKey = queryKeys.orders.detail(orderId);
      const previousDetail =
        queryClient.getQueryData<OrderDetailResponse>(detailKey);

      queryClient.setQueriesData<CachedOrderListData>(
        { queryKey: ["orders", "list"] },
        (existing) => {
          if (!existing) {
            return existing;
          }
          if (isInfiniteOrderListData(existing)) {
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
          }
          return {
            ...existing,
            data: existing.data.map((order) =>
              order.id === orderId
                ? { ...order, status: payload.status }
                : order,
            ),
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
