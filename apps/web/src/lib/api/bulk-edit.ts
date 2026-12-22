import type {
  BulkEditOffersPreviewRequest,
  BulkEditOffersPreviewResponse,
  BulkEditOffersRequest,
  BulkEditOffersResponse,
  BulkEditSelectionResponse,
  BulkEditSetsPreviewRequest,
  BulkEditSetsPreviewResponse,
  BulkEditSetsRequest,
  BulkEditSetsResponse,
  CreateBulkEditSelectionRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function createBulkEditSelection(
  payload: CreateBulkEditSelectionRequest,
): Promise<BulkEditSelectionResponse> {
  return apiRequest<BulkEditSelectionResponse>("/v1/bulk-edit/selections", {
    method: "POST",
    body: payload,
  });
}

export function getBulkEditSelection(
  selectionId: string,
  signal?: AbortSignal,
): Promise<BulkEditSelectionResponse> {
  return apiRequest<BulkEditSelectionResponse>(
    `/v1/bulk-edit/selections/${encodeURIComponent(selectionId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function previewBulkEditSets(
  payload: BulkEditSetsPreviewRequest,
  signal?: AbortSignal,
): Promise<BulkEditSetsPreviewResponse> {
  return apiRequest<BulkEditSetsPreviewResponse>(
    "/v1/bundles/bulk-edit/preview",
    {
      method: "POST",
      body: payload,
      signal,
    },
  );
}

export function bulkEditSets(
  payload: BulkEditSetsRequest,
  idempotencyKey?: string,
): Promise<BulkEditSetsResponse> {
  return apiRequest<BulkEditSetsResponse>("/v1/bundles/bulk-edit", {
    method: "POST",
    body: payload,
    idempotencyKey,
  });
}

export function previewBulkEditOffers(
  payload: BulkEditOffersPreviewRequest,
  signal?: AbortSignal,
): Promise<BulkEditOffersPreviewResponse> {
  return apiRequest<BulkEditOffersPreviewResponse>(
    "/v1/marketplace-offers/bulk-edit/preview",
    {
      method: "POST",
      body: payload,
      signal,
    },
  );
}

export function bulkEditOffers(
  payload: BulkEditOffersRequest,
  idempotencyKey?: string,
): Promise<BulkEditOffersResponse> {
  return apiRequest<BulkEditOffersResponse>(
    "/v1/marketplace-offers/bulk-edit",
    {
      method: "POST",
      body: payload,
      idempotencyKey,
    },
  );
}
