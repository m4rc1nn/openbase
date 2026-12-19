import type {
  CancelShipmentResponse,
  DispatchShipmentRequest,
  DispatchShipmentResponse,
  LabelDisposition,
  ShipmentDispatchStatusResponse,
  ShipmentTrackingResponse,
  WzaCreatePickupRequest,
  WzaCreatePickupResponse,
  WzaDeliveryProposalsResponse,
  WzaPickupProposalsRequest,
  WzaPickupProposalsResponse,
} from "@openbase/contracts";
import { API_PROXY_BASE, apiRequest } from "./client";
import { parseApiErrorResponse } from "./errors";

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

export function getWzaDeliveryProposals(
  orderId: string,
  courierIntegrationId?: string,
  signal?: AbortSignal,
): Promise<WzaDeliveryProposalsResponse> {
  const qs = courierIntegrationId
    ? `?courierIntegrationId=${encodeURIComponent(courierIntegrationId)}`
    : "";
  return apiRequest<WzaDeliveryProposalsResponse>(
    `/v1/orders/${encodeURIComponent(orderId)}/wza/delivery-proposals${qs}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function cancelOrderShipment(
  orderId: string,
): Promise<CancelShipmentResponse> {
  return apiRequest<CancelShipmentResponse>(
    `/v1/shipments/${encodeURIComponent(orderId)}/cancel`,
    {
      method: "POST",
    },
  );
}

export function getShipmentLabelUrl(
  orderId: string,
  disposition?: LabelDisposition,
): string {
  const base = `${API_PROXY_BASE}/v1/shipments/${encodeURIComponent(orderId)}/label`;
  if (!disposition) {
    return base;
  }
  return `${base}?disposition=${encodeURIComponent(disposition)}`;
}

async function fetchPdfResponse(
  path: string,
  orderIds: readonly string[],
  disposition: LabelDisposition,
): Promise<{ readonly blob: Blob; readonly headers: Headers }> {
  const response = await fetch(
    `${API_PROXY_BASE}${path}?disposition=${encodeURIComponent(disposition)}`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/pdf, application/problem+json",
      },
      body: JSON.stringify({ orderIds }),
    },
  );

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  return { blob: await response.blob(), headers: response.headers };
}

export async function fetchBatchShipmentLabelsPdf(
  orderIds: readonly string[],
  disposition: LabelDisposition = "inline",
): Promise<{
  readonly blob: Blob;
  readonly mergedCount: number;
  readonly skippedCount: number;
}> {
  const { blob, headers } = await fetchPdfResponse(
    "/v1/shipments/labels/batch",
    orderIds,
    disposition,
  );
  const mergedCount = Number(headers.get("X-OpenBase-Labels-Count") ?? "0");
  const skippedCount = Number(headers.get("X-OpenBase-Labels-Skipped") ?? "0");
  return {
    blob,
    mergedCount: Number.isFinite(mergedCount) ? mergedCount : 0,
    skippedCount: Number.isFinite(skippedCount) ? skippedCount : 0,
  };
}

export async function fetchWzaProtocolPdf(
  orderIds: readonly string[],
  disposition: LabelDisposition = "inline",
): Promise<Blob> {
  const { blob } = await fetchPdfResponse(
    "/v1/shipments/wza/protocol",
    orderIds,
    disposition,
  );
  return blob;
}

export function fetchWzaPickupProposals(
  payload: WzaPickupProposalsRequest,
  signal?: AbortSignal,
): Promise<WzaPickupProposalsResponse> {
  return apiRequest<WzaPickupProposalsResponse>(
    "/v1/shipments/wza/pickup-proposals",
    {
      method: "POST",
      body: payload,
      signal,
    },
  );
}

export function createWzaPickup(
  payload: WzaCreatePickupRequest,
): Promise<WzaCreatePickupResponse> {
  return apiRequest<WzaCreatePickupResponse>("/v1/shipments/wza/pickups", {
    method: "POST",
    body: payload,
  });
}
