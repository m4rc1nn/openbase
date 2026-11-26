import type {
  DispatchShipmentRequest,
  DispatchShipmentResponse,
  ShipmentDispatchStatusResponse,
  ShipmentTrackingResponse,
} from "@openbase/contracts";
import { API_PROXY_BASE, apiRequest } from "./client";

export function dispatchShipment(
  payload: DispatchShipmentRequest,
  idempotencyKey: string,
): Promise<DispatchShipmentResponse> {
  return apiRequest<DispatchShipmentResponse>("/v1/shipments", {
    method: "POST",
    body: payload,
    idempotencyKey,
  });
}

export function getShipmentDispatchStatus(
  dispatchId: string,
  signal?: AbortSignal,
): Promise<ShipmentDispatchStatusResponse> {
  return apiRequest<ShipmentDispatchStatusResponse>(
    `/v1/shipments/dispatches/${encodeURIComponent(dispatchId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function getShipmentTracking(
  orderId: string,
  signal?: AbortSignal,
): Promise<ShipmentTrackingResponse> {
  return apiRequest<ShipmentTrackingResponse>(
    `/v1/shipments/${encodeURIComponent(orderId)}/tracking`,
    {
      method: "GET",
      signal,
    },
  );
}

export function getShipmentLabelUrl(orderId: string): string {
  return `${API_PROXY_BASE}/v1/shipments/${encodeURIComponent(orderId)}/label`;
}
