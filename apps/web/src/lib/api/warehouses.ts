import type {
  CreateWarehouseRequest,
  ListWarehousesResponse,
  UpdateWarehouseRequest,
  Warehouse,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listWarehouses(
  signal?: AbortSignal,
): Promise<ListWarehousesResponse> {
  return apiRequest<ListWarehousesResponse>("/v1/warehouses", {
    method: "GET",
    signal,
  });
}

export function createWarehouse(
  payload: CreateWarehouseRequest,
): Promise<Warehouse> {
  return apiRequest<Warehouse>("/v1/warehouses", {
    method: "POST",
    body: payload,
  });
}

export function updateWarehouse(
  warehouseId: string,
  payload: UpdateWarehouseRequest,
): Promise<Warehouse> {
  return apiRequest<Warehouse>(
    `/v1/warehouses/${encodeURIComponent(warehouseId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}
