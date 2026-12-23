"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  BulkStockAdjustmentRequest,
  InventoryLevelsQuery,
  InventoryLotsQuery,
  InventoryMovementsQuery,
  InventoryReservationsQuery,
  StockAdjustmentRequest,
} from "@openbase/contracts";
import {
  adjustInventoryStock,
  bulkAdjustInventoryStock,
  listInventoryLevels,
  listInventoryLots,
  listInventoryMovements,
  listInventoryReservations,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const initialCursor: string | undefined = undefined;

export function useInventoryReservations(
  filters: InventoryReservationsQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.inventory.reservations(filters),
    queryFn: ({ signal }) => listInventoryReservations(filters, signal),
    enabled,
  });
}

export function useInventoryLots(
  filters: InventoryLotsQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.inventory.lots(filters),
    queryFn: ({ signal }) => listInventoryLots(filters, signal),
    enabled,
  });
}

export function useInfiniteInventoryLevels(
  filters: InventoryLevelsQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    enabled,
    queryKey: queryKeys.inventory.levels(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listInventoryLevels(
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

export function useInfiniteInventoryMovements(
  filters: InventoryMovementsQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    enabled,
    queryKey: queryKeys.inventory.movements(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listInventoryMovements(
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

export function useAdjustStockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      payload,
      idempotencyKey,
    }: {
      payload: StockAdjustmentRequest;
      idempotencyKey: string;
    }) => adjustInventoryStock(payload, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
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

export function useBulkAdjustStockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      payload,
      idempotencyKey,
    }: {
      payload: BulkStockAdjustmentRequest;
      idempotencyKey: string;
    }) => bulkAdjustInventoryStock(payload, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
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
