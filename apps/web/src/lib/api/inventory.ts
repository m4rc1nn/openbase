import type {
  InventoryLevelsQuery,
  InventoryMovementsQuery,
  ListInventoryLevelsResponse,
  ListInventoryMovementsResponse,
  StockAdjustmentRequest,
  StockAdjustmentResponse,
  TriggerInventorySyncRequest,
  TriggerInventorySyncResponse,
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
      warehouseId: query.warehouseId,
      variantId: query.variantId,
      sku: query.sku,
      hasLowStock: query.hasLowStock,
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

export function listInventoryMovements(
  query: InventoryMovementsQuery = {},
  signal?: AbortSignal,
): Promise<ListInventoryMovementsResponse> {
  return apiRequest<ListInventoryMovementsResponse>("/v1/inventory/movements", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      warehouseId: query.warehouseId,
      variantId: query.variantId,
      type: query.type,
    },
    signal,
  });
}

export function triggerInventorySync(
  payload: TriggerInventorySyncRequest,
): Promise<TriggerInventorySyncResponse> {
  return apiRequest<TriggerInventorySyncResponse>("/v1/inventory/sync", {
    method: "POST",
    body: payload,
  });
}
