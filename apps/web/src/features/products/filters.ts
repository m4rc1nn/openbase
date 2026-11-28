import { ProductStatus, ProductStockStatus } from "@openbase/contracts";

export interface ProductsUrlFilters {
  readonly status?: ProductStatus;
  readonly stockStatus?: ProductStockStatus;
  readonly warehouseId?: string;
  readonly integrationId?: string;
  readonly search?: string;
}

export interface ProductsUrlState {
  readonly filters: ProductsUrlFilters;
  readonly productId: string | null;
}

export interface ProductsUrlPatch {
  readonly status?: ProductStatus | null;
  readonly stockStatus?: ProductStockStatus | null;
  readonly warehouseId?: string | null;
  readonly integrationId?: string | null;
  readonly search?: string | null;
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

  const rawWarehouseId = params.get("warehouseId")?.trim();
  const warehouseId =
    rawWarehouseId && rawWarehouseId.length > 0 ? rawWarehouseId : undefined;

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

  return {
    filters: {
      ...(status ? { status } : {}),
      ...(stockStatus ? { stockStatus } : {}),
      ...(warehouseId ? { warehouseId } : {}),
      ...(integrationId ? { integrationId } : {}),
      ...(search ? { search } : {}),
    },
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
  applyField("warehouseId", patch.warehouseId);
  applyField("integrationId", patch.integrationId);
  applyField("search", patch.search);
  applyField("productId", patch.productId);

  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function countActiveProductFilters(filters: ProductsUrlFilters): number {
  let count = 0;
  if (filters.status) count += 1;
  if (filters.stockStatus) count += 1;
  if (filters.warehouseId) count += 1;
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
    warehouseId: filters.warehouseId ?? null,
    integrationId: filters.integrationId ?? null,
    search: filters.search ?? null,
  });
}

