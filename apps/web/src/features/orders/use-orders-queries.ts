"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { BatchUpdateOrderStatus } from "@openbase/contracts";
import { useIntegrationSummariesQuery } from "@/hooks/use-integration-queries";
import {
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
} from "@/hooks/use-order-queries";
import {
  batchUpdateOrderStatus,
  listOrders,
  syncIntegrationOrders,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { toLocalDateBoundaryIso, type OrdersUrlFilters } from "./filters";

export const ORDERS_PAGE_SIZE = 50;

export { useOrderDetailQuery, useUpdateOrderStatusMutation };
export const useIntegrationsFilterQuery = useIntegrationSummariesQuery;

export function useOrdersInfiniteQuery(
  filters: OrdersUrlFilters & { readonly limit?: number },
) {
  return useInfiniteQuery({
    queryKey: queryKeys.orders.list(filters),
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listOrders(
        {
          ...filters,
          ...(filters.createdFrom
            ? {
                createdFrom: toLocalDateBoundaryIso(
                  filters.createdFrom,
                  "start",
                ),
              }
            : {}),
          ...(filters.createdTo
            ? { createdTo: toLocalDateBoundaryIso(filters.createdTo, "end") }
            : {}),
          limit: filters.limit ?? ORDERS_PAGE_SIZE,
          ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.pageInfo.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
}

export function useSyncMarketplaceOrdersMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (integrationIds: readonly string[]) => {
      const results = await Promise.all(
        integrationIds.map((id) => syncIntegrationOrders(id)),
      );
      return results;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all() });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.summaries(),
      });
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
