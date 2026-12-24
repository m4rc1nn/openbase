import type {
  CreateDeliveryRequest,
  DeliveriesQuery,
  DeliveryDetail,
  DeliveryPrefillQuery,
  DeliveryPrefillResponse,
  DeliverySuppliersResponse,
  ListDeliveriesResponse,
  ReceiveDeliveryRequest,
  UpdateDeliveryRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

function buildDeliveriesQueryString(query: DeliveriesQuery): string {
  const params = new URLSearchParams();
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.status) params.set("status", query.status);
  if (query.variantId) params.set("variantId", query.variantId);
  if (query.search) params.set("search", query.search);
  if (query.supplierName) params.set("supplierName", query.supplierName);
  if (query.receivedFrom) params.set("receivedFrom", query.receivedFrom);
  if (query.receivedTo) params.set("receivedTo", query.receivedTo);
  const encoded = params.toString();
  return encoded.length > 0 ? `?${encoded}` : "";
}

export function listDeliveries(
  query: DeliveriesQuery = {},
  signal?: AbortSignal,
): Promise<ListDeliveriesResponse> {
  return apiRequest<ListDeliveriesResponse>(
    `/v1/deliveries${buildDeliveriesQueryString(query)}`,
    { signal },
  );
}

export function listDeliverySuppliers(
  signal?: AbortSignal,
): Promise<DeliverySuppliersResponse> {
  return apiRequest<DeliverySuppliersResponse>("/v1/deliveries/suppliers", {
    signal,
  });
}

export function prefillDeliveryVariants(
  query: DeliveryPrefillQuery,
  signal?: AbortSignal,
): Promise<DeliveryPrefillResponse> {
  const params = new URLSearchParams();
  if (query.productIds) params.set("productIds", query.productIds);
  if (query.variantIds) params.set("variantIds", query.variantIds);
  const encoded = params.toString();
  return apiRequest<DeliveryPrefillResponse>(
    `/v1/deliveries/prefill${encoded.length > 0 ? `?${encoded}` : ""}`,
    { signal },
  );
}

export function getDelivery(
  deliveryId: string,
  signal?: AbortSignal,
): Promise<DeliveryDetail> {
  return apiRequest<DeliveryDetail>(
    `/v1/deliveries/${encodeURIComponent(deliveryId)}`,
    { signal },
  );
}

export function createDelivery(
  payload: CreateDeliveryRequest,
  idempotencyKey?: string,
): Promise<DeliveryDetail> {
  return apiRequest<DeliveryDetail>("/v1/deliveries", {
    method: "POST",
    body: payload,
    ...(idempotencyKey
      ? { headers: { "Idempotency-Key": idempotencyKey } }
      : {}),
  });
}

export function updateDelivery(
  deliveryId: string,
  payload: UpdateDeliveryRequest,
): Promise<DeliveryDetail> {
  return apiRequest<DeliveryDetail>(
    `/v1/deliveries/${encodeURIComponent(deliveryId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function receiveDelivery(
  deliveryId: string,
  payload: ReceiveDeliveryRequest,
  idempotencyKey?: string,
): Promise<DeliveryDetail> {
  return apiRequest<DeliveryDetail>(
    `/v1/deliveries/${encodeURIComponent(deliveryId)}/receive`,
    {
      method: "POST",
      body: payload,
      ...(idempotencyKey
        ? { headers: { "Idempotency-Key": idempotencyKey } }
        : {}),
    },
  );
}

export function deleteDelivery(deliveryId: string): Promise<void> {
  return apiRequest(`/v1/deliveries/${encodeURIComponent(deliveryId)}`, {
    method: "DELETE",
    parseAs: "void",
  });
}
