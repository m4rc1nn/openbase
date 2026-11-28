"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  BulkStockAdjustmentRequest,
  CreateWarehouseRequest,
  InventoryLevelsQuery,
  InventoryMovementsQuery,
  StockAdjustmentRequest,
  UpdateWarehouseRequest,
} from "@openbase/contracts";
import {
  adjustInventoryStock,
  bulkAdjustInventoryStock,
  createWarehouse,
  listInventoryLevels,
  listInventoryMovements,
  listWarehouses,
  updateWarehouse,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const initialCursor: string | undefined = undefined;

export function useWarehouses() {
  return useQuery({
    queryKey: queryKeys.warehouses.list(),
    queryFn: ({ signal }) => listWarehouses(signal),
  });
}

export function useCreateWarehouseMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateWarehouseRequest) => createWarehouse(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.warehouses.all(),
      });
    },
  });
}

export function useUpdateWarehouseMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      warehouseId,
      payload,
    }: {
      warehouseId: string;
      payload: UpdateWarehouseRequest;
    }) => updateWarehouse(warehouseId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.warehouses.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
    },
  });
}

export function useInfiniteInventoryLevels(filters: InventoryLevelsQuery) {
  return useInfiniteQuery({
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
) {
  return useInfiniteQuery({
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
    },
  });
}
