import type {
  BatchUpdateOrderStatus,
  BatchUpdateOrderStatusResponse,
  ListOrdersResponse,
  OrderDetailResponse,
  OrderListQuery,
  OrderSummary,
  UpdateOrderStatusRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listOrders(
  query: OrderListQuery = {},
  signal?: AbortSignal,
): Promise<ListOrdersResponse> {
  return apiRequest<ListOrdersResponse>("/v1/orders", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      status: query.status,
      statusGroup: query.statusGroup,
      paymentStatus: query.paymentStatus,
      integrationId: query.integrationId,
      search: query.search,
      createdFrom: query.createdFrom,
      createdTo: query.createdTo,
    },
    signal,
  });
}

export function getOrderDetail(
  orderId: string,
  signal?: AbortSignal,
): Promise<OrderDetailResponse> {
  return apiRequest<OrderDetailResponse>(
    `/v1/orders/${encodeURIComponent(orderId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function updateOrderStatus(
  orderId: string,
  payload: UpdateOrderStatusRequest,
): Promise<OrderSummary> {
  return apiRequest<OrderSummary>(
    `/v1/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function batchUpdateOrderStatus(
  payload: BatchUpdateOrderStatus,
): Promise<BatchUpdateOrderStatusResponse> {
  return apiRequest<BatchUpdateOrderStatusResponse>("/v1/orders/batch-status", {
    method: "POST",
    body: payload,
  });
}
