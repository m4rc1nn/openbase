import type {
  CreateSetFromOfferRequest,
  ProductListing,
  ProductSummary,
  ProductVariant,
  SetBundleComponentsRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export interface CreateSetFromOfferResponse {
  readonly product: ProductSummary;
  readonly listing: ProductListing;
}

export function updateBundleComponents(
  variantId: string,
  payload: SetBundleComponentsRequest,
): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(
    `/v1/variants/${encodeURIComponent(variantId)}/bundle-components`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function createSetFromOffer(
  payload: CreateSetFromOfferRequest,
): Promise<CreateSetFromOfferResponse> {
  return apiRequest<CreateSetFromOfferResponse>("/v1/bundles/from-offer", {
    method: "POST",
    body: payload,
  });
}
