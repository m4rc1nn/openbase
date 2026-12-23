import type {
  CreateDeliveryOrder,
  DeliveryOrder,
  ListDeliveryOrders,
  ReceiveDeliveryOrder,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listDeliveryOrders(
  signal?: AbortSignal,
): Promise<ListDeliveryOrders> {
  return apiRequest("/v1/delivery-orders", { method: "GET", signal });
}
export function createDeliveryOrder(
  payload: CreateDeliveryOrder,
): Promise<DeliveryOrder> {
  return apiRequest("/v1/delivery-orders", { method: "POST", body: payload });
}

export function receiveDeliveryOrder(
  id: string,
  payload: ReceiveDeliveryOrder,
  idempotencyKey: string,
) {
  return apiRequest(`/v1/delivery-orders/${encodeURIComponent(id)}/receive`, {
    method: "POST",
    body: payload,
    idempotencyKey,
  });
}
