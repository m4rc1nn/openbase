import type {
  CancelShipmentResponse,
  CreatePickupRequest,
  CreatePickupResponse,
  DeliveryProposalsResponse,
  DispatchShipmentRequest,
  DispatchShipmentResponse,
  LabelDisposition,
  PickupProposalsRequest,
  PickupProposalsResponse,
  ShipmentDispatchStatusResponse,
  ShipmentTrackingResponse,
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
): Promise<DeliveryProposalsResponse> {
  const qs = courierIntegrationId
    ? `?courierIntegrationId=${encodeURIComponent(courierIntegrationId)}`
    : "";
  return apiRequest<DeliveryProposalsResponse>(
    `/v1/orders/${encodeURIComponent(orderId)}/delivery-proposals${qs}`,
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
    "/v1/shipments/protocol",
    orderIds,
    disposition,
  );
  return blob;
}

export function fetchWzaPickupProposals(
  payload: PickupProposalsRequest,
  signal?: AbortSignal,
): Promise<PickupProposalsResponse> {
  return apiRequest<PickupProposalsResponse>("/v1/shipments/pickup-proposals", {
    method: "POST",
    body: payload,
    signal,
  });
}

export function createWzaPickup(
  payload: CreatePickupRequest,
): Promise<CreatePickupResponse> {
  return apiRequest<CreatePickupResponse>("/v1/shipments/pickups", {
    method: "POST",
    body: payload,
  });
}
