import type {
  BulkEditProductsPreviewRequest,
  BulkEditProductsPreviewResponse,
  BulkEditProductsRequest,
  BulkEditProductsResponse,
  BulkUpdateProductStatusRequest,
  BulkUpdateProductStatusResponse,
  CreateProductListingRequest,
  CreateProductRequest,
  CreateProductVariantInput,
  ImportRun,
  ListImportRunsResponse,
  ListProductsResponse,
  ListStorageVariantsResponse,
  ProductDetailResponse,
  ProductListing,
  ProductListQuery,
  ProductSummary,
  ProductVariant,
  StartImportOffersRequest,
  StorageVariantsQuery,
  UpdateProductListingRequest,
  UpdateProductRequest,
  UpdateProductVariantRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listProducts(
  query: ProductListQuery = {},
  signal?: AbortSignal,
): Promise<ListProductsResponse> {
  return apiRequest<ListProductsResponse>("/v1/products", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      status: query.status,
      search: query.search,
      hasLowStock: query.hasLowStock,
      nearExpiryOnly: query.nearExpiryOnly,
      expiryStatus: query.expiryStatus,
      stockStatus: query.stockStatus,
      integrationId: query.integrationId,
      kind: query.kind,
    },
    signal,
  });
}

export function listStorageVariants(
  query: StorageVariantsQuery = {},
  signal?: AbortSignal,
): Promise<ListStorageVariantsResponse> {
  return apiRequest<ListStorageVariantsResponse>("/v1/products/variants", {
    method: "GET",
    query: {
      cursor: query.cursor,
      limit: query.limit,
      status: query.status,
      search: query.search,
      nearExpiryOnly: query.nearExpiryOnly,
      expiryStatus: query.expiryStatus,
      stockStatus: query.stockStatus,
      integrationId: query.integrationId,
      sort: query.sort,
    },
    signal,
  });
}

export function getProductDetail(
  productId: string,
  signal?: AbortSignal,
): Promise<ProductDetailResponse> {
  return apiRequest<ProductDetailResponse>(
    `/v1/products/${encodeURIComponent(productId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function createProduct(
  payload: CreateProductRequest,
): Promise<ProductSummary> {
  return apiRequest<ProductSummary>("/v1/products", {
    method: "POST",
    body: payload,
  });
}

export function updateProduct(
  productId: string,
  payload: UpdateProductRequest,
): Promise<ProductSummary> {
  return apiRequest<ProductSummary>(
    `/v1/products/${encodeURIComponent(productId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function deleteProduct(
  productId: string,
  options?: { readonly unlinkListings?: boolean },
): Promise<void> {
  return apiRequest(`/v1/products/${encodeURIComponent(productId)}`, {
    method: "DELETE",
    query: options?.unlinkListings ? { unlinkListings: true } : undefined,
    parseAs: "void",
  });
}

export function duplicateProduct(productId: string): Promise<ProductSummary> {
  return apiRequest<ProductSummary>(
    `/v1/products/${encodeURIComponent(productId)}/duplicate`,
    {
      method: "POST",
    },
  );
}

export function bulkUpdateProductStatus(
  payload: BulkUpdateProductStatusRequest,
): Promise<BulkUpdateProductStatusResponse> {
  return apiRequest<BulkUpdateProductStatusResponse>(
    "/v1/products/bulk-status",
    {
      method: "POST",
      body: payload,
    },
  );
}

export function createProductVariant(
  productId: string,
  payload: CreateProductVariantInput,
): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(
    `/v1/products/${encodeURIComponent(productId)}/variants`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export function updateProductVariant(
  productId: string,
  variantId: string,
  payload: UpdateProductVariantRequest,
): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(
    `/v1/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function deleteProductVariant(
  productId: string,
  variantId: string,
  options?: { readonly unlinkListings?: boolean },
): Promise<void> {
  return apiRequest(
    `/v1/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
    {
      method: "DELETE",
      query: options?.unlinkListings ? { unlinkListings: true } : undefined,
      parseAs: "void",
    },
  );
}

export function createProductListing(
  variantId: string,
  payload: CreateProductListingRequest,
): Promise<ProductListing> {
  return apiRequest<ProductListing>(
    `/v1/variants/${encodeURIComponent(variantId)}/listings`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export function updateProductListing(
  variantId: string,
  listingId: string,
  payload: UpdateProductListingRequest,
): Promise<ProductListing> {
  return apiRequest<ProductListing>(
    `/v1/variants/${encodeURIComponent(variantId)}/listings/${encodeURIComponent(listingId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function deleteProductListing(
  variantId: string,
  listingId: string,
): Promise<void> {
  return apiRequest(
    `/v1/variants/${encodeURIComponent(variantId)}/listings/${encodeURIComponent(listingId)}`,
    {
      method: "DELETE",
      parseAs: "void",
    },
  );
}

export function startImportOffers(
  integrationId: string,
  payload: StartImportOffersRequest,
  idempotencyKey?: string,
): Promise<ImportRun> {
  return apiRequest<ImportRun>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/import-offers`,
    {
      method: "POST",
      body: payload,
      idempotencyKey,
    },
  );
}

export function getImportRun(
  integrationId: string,
  runId: string,
  signal?: AbortSignal,
): Promise<ImportRun> {
  return apiRequest<ImportRun>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/import-offers/${encodeURIComponent(runId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function listImportRuns(
  integrationId: string,
  signal?: AbortSignal,
): Promise<ListImportRunsResponse> {
  return apiRequest<ListImportRunsResponse>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/import-offers`,
    {
      method: "GET",
      signal,
    },
  );
}

export function previewBulkEditProducts(
  payload: BulkEditProductsPreviewRequest,
  signal?: AbortSignal,
): Promise<BulkEditProductsPreviewResponse> {
  return apiRequest<BulkEditProductsPreviewResponse>(
    "/v1/products/bulk-edit/preview",
    {
      method: "POST",
      body: payload,
      signal,
    },
  );
}

export function bulkEditProducts(
  payload: BulkEditProductsRequest,
  idempotencyKey?: string,
): Promise<BulkEditProductsResponse> {
  return apiRequest<BulkEditProductsResponse>("/v1/products/bulk-edit", {
    method: "POST",
    body: payload,
    idempotencyKey,
  });
}
