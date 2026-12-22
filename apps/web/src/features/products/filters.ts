import { ProductStatus, ProductStockStatus } from "@openbase/contracts";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  parsePageSizeParam,
  serializePageSizeParam,
  type TablePageSizeSetting,
} from "@/components/data-table";

export interface ProductsUrlFilters {
  readonly status?: ProductStatus;
  readonly stockStatus?: ProductStockStatus;
  readonly nearExpiryOnly?: boolean;
  readonly integrationId?: string;
  readonly search?: string;
}

export interface ProductsUrlState {
  readonly filters: ProductsUrlFilters;
  readonly pageSize: TablePageSizeSetting;
  readonly productId: string | null;
}

export interface ProductsUrlPatch {
  readonly status?: ProductStatus | null;
  readonly stockStatus?: ProductStockStatus | null;
  readonly nearExpiryOnly?: boolean | null;
  readonly integrationId?: string | null;
  readonly search?: string | null;
  readonly pageSize?: TablePageSizeSetting | null;
  readonly productId?: string | null;
}

const PRODUCT_STATUS_LOOKUP: Readonly<Record<string, ProductStatus>> = {
  [ProductStatus.ACTIVE]: ProductStatus.ACTIVE,
  [ProductStatus.ARCHIVED]: ProductStatus.ARCHIVED,
};

const PRODUCT_STOCK_STATUS_LOOKUP: Readonly<
  Record<string, ProductStockStatus>
> = {
  [ProductStockStatus.IN_STOCK]: ProductStockStatus.IN_STOCK,
  [ProductStockStatus.LOW_STOCK]: ProductStockStatus.LOW_STOCK,
  [ProductStockStatus.OUT_OF_STOCK]: ProductStockStatus.OUT_OF_STOCK,
};

export interface SearchParamsLike {
  get(name: string): string | null;
  toString(): string;
}

export function parseProductStatusParam(
  value: string | null,
): ProductStatus | undefined {
  if (!value) return undefined;
  return PRODUCT_STATUS_LOOKUP[value];
}

export function parseProductStockStatusParam(
  value: string | null,
): ProductStockStatus | undefined {
  if (!value) return undefined;
  return PRODUCT_STOCK_STATUS_LOOKUP[value];
}

export function parseProductsSearchParams(
  params: SearchParamsLike,
): ProductsUrlState {
  const status = parseProductStatusParam(params.get("status"));
  const stockStatus = parseProductStockStatusParam(params.get("stockStatus"));
  const nearExpiryRaw = params.get("nearExpiry");
  const nearExpiryOnly =
    nearExpiryRaw === "true" || nearExpiryRaw === "1" ? true : undefined;

  const rawIntegrationId = params.get("integrationId")?.trim();
  const integrationId =
    rawIntegrationId && rawIntegrationId.length > 0
      ? rawIntegrationId
      : undefined;

  const rawSearch = params.get("search")?.trim();
  const search = rawSearch && rawSearch.length > 0 ? rawSearch : undefined;

  const rawProductId = params.get("productId")?.trim();
  const productId =
    rawProductId && rawProductId.length > 0 ? rawProductId : null;

  const pageSize = parsePageSizeParam(params.get("limit"));

  return {
    filters: {
      ...(status ? { status } : {}),
      ...(stockStatus ? { stockStatus } : {}),
      ...(nearExpiryOnly ? { nearExpiryOnly } : {}),
      ...(integrationId ? { integrationId } : {}),
      ...(search ? { search } : {}),
    },
    pageSize,
    productId,
  };
}

export function buildProductsUrl(
  pathname: string,
  currentParams: SearchParamsLike,
  patch: ProductsUrlPatch,
): string {
  const next = new URLSearchParams(currentParams.toString());

  const applyField = (key: string, value: string | null | undefined) => {
    if (value === undefined) return;
    if (value === null || value.trim().length === 0) {
      next.delete(key);
    } else {
      next.set(key, value.trim());
    }
  };

  applyField("status", patch.status);
  applyField("stockStatus", patch.stockStatus);
  if (patch.nearExpiryOnly !== undefined) {
    if (patch.nearExpiryOnly) {
      next.set("nearExpiry", "true");
    } else {
      next.delete("nearExpiry");
    }
  }
  applyField("integrationId", patch.integrationId);
  applyField("search", patch.search);
  applyField("productId", patch.productId);
  if (patch.pageSize !== undefined) {
    const serialized =
      patch.pageSize === null
        ? serializePageSizeParam(DEFAULT_TABLE_PAGE_SIZE)
        : serializePageSizeParam(patch.pageSize);
    applyField("limit", serialized);
  }

  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function countActiveProductFilters(filters: ProductsUrlFilters): number {
  let count = 0;
  if (filters.status) count += 1;
  if (filters.stockStatus) count += 1;
  if (filters.nearExpiryOnly) count += 1;
  if (filters.integrationId) count += 1;
  if (filters.search) count += 1;
  return count;
}

export function serializeProductFiltersKey(
  filters: ProductsUrlFilters,
): string {
  return JSON.stringify({
    status: filters.status ?? null,
    stockStatus: filters.stockStatus ?? null,
    nearExpiryOnly: filters.nearExpiryOnly ?? false,
    integrationId: filters.integrationId ?? null,
    search: filters.search ?? null,
  });
}
