import type {
  BulkStockAdjustmentRequest,
  BulkStockAdjustmentResponse,
  InventoryLevelsQuery,
  InventoryLot,
  InventoryLotsQuery,
  InventoryMovementsQuery,
  InventoryReservationsQuery,
  ListInventoryLevelsResponse,
  ListInventoryLotsResponse,
  ListInventoryMovementsResponse,
  ListInventoryReservationsResponse,
  StockAdjustmentRequest,
  StockAdjustmentResponse,
  TriggerInventorySyncRequest,
  TriggerInventorySyncResponse,
  UpdateInventoryLotRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listInventoryLevels(
  query: InventoryLevelsQuery = {},
  signal?: AbortSignal,
): Promise<ListInventoryLevelsResponse> {
  return apiRequest<ListInventoryLevelsResponse>("/v1/inventory/levels", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      variantId: query.variantId,
      sku: query.sku,
      search: query.search,
      hasLowStock: query.hasLowStock,
      hasShortage: query.hasShortage,
    },
    signal,
  });
}

export function adjustInventoryStock(
  payload: StockAdjustmentRequest,
  idempotencyKey?: string,
): Promise<StockAdjustmentResponse> {
  return apiRequest<StockAdjustmentResponse>("/v1/inventory/adjustments", {
    method: "POST",
    body: payload,
    idempotencyKey,
  });
}

export function bulkAdjustInventoryStock(
  payload: BulkStockAdjustmentRequest,
  idempotencyKey?: string,
): Promise<BulkStockAdjustmentResponse> {
  return apiRequest<BulkStockAdjustmentResponse>(
    "/v1/inventory/adjustments/bulk",
    {
      method: "POST",
      body: payload,
      idempotencyKey,
    },
  );
}

export function listInventoryMovements(
  query: InventoryMovementsQuery = {},
  signal?: AbortSignal,
): Promise<ListInventoryMovementsResponse> {
  return apiRequest<ListInventoryMovementsResponse>("/v1/inventory/movements", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      variantId: query.variantId,
      type: query.type,
    },
    signal,
  });
}

export function listInventoryReservations(
  query: InventoryReservationsQuery = {},
  signal?: AbortSignal,
): Promise<ListInventoryReservationsResponse> {
  return apiRequest<ListInventoryReservationsResponse>(
    "/v1/inventory/reservations",
    {
      method: "GET",
      query: {
        variantId: query.variantId,
        status: query.status,
        limit: query.limit,
      },
      signal,
    },
  );
}

export function listInventoryLots(
  query: InventoryLotsQuery = {},
  signal?: AbortSignal,
): Promise<ListInventoryLotsResponse> {
  return apiRequest<ListInventoryLotsResponse>("/v1/inventory/lots", {
    method: "GET",
    query: {
      variantId: query.variantId,
      activeOnly: query.activeOnly,
      depletedOnly: query.depletedOnly,
      limit: query.limit,
    },
    signal,
  });
}

export function updateInventoryLot(
  lotId: string,
  payload: UpdateInventoryLotRequest,
): Promise<InventoryLot> {
  return apiRequest<InventoryLot>(
    `/v1/inventory/lots/${encodeURIComponent(lotId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function triggerInventorySync(
  payload: TriggerInventorySyncRequest,
): Promise<TriggerInventorySyncResponse> {
  return apiRequest<TriggerInventorySyncResponse>("/v1/inventory/sync", {
    method: "POST",
    body: payload,
  });
}
