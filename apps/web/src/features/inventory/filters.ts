import { InventoryMovementType } from "@openbase/contracts";

export type InventoryTab = "levels" | "movements";

export interface InventoryUrlFilters {
  readonly tab: InventoryTab;
  readonly warehouseId?: string;
  readonly variantId?: string;
  readonly search?: string;
  readonly hasLowStock?: boolean;
  readonly hasShortage?: boolean;
  readonly movementType?: InventoryMovementType;
}

export interface InventoryUrlPatch {
  readonly tab?: InventoryTab | null;
  readonly warehouseId?: string | null;
  readonly variantId?: string | null;
  readonly search?: string | null;
  readonly hasLowStock?: boolean | null;
  readonly hasShortage?: boolean | null;
  readonly movementType?: InventoryMovementType | null;
}

const MOVEMENT_TYPE_LOOKUP: Readonly<Record<string, InventoryMovementType>> = {
  [InventoryMovementType.ADJUSTMENT]: InventoryMovementType.ADJUSTMENT,
  [InventoryMovementType.RECEIPT]: InventoryMovementType.RECEIPT,
  [InventoryMovementType.RESERVATION]: InventoryMovementType.RESERVATION,
  [InventoryMovementType.RELEASE]: InventoryMovementType.RELEASE,
  [InventoryMovementType.DISPATCH]: InventoryMovementType.DISPATCH,
  [InventoryMovementType.RETURN]: InventoryMovementType.RETURN,
};

export interface SearchParamsLike {
  get(name: string): string | null;
  toString(): string;
}

export function parseMovementTypeParam(
  value: string | null,
): InventoryMovementType | undefined {
  if (!value) return undefined;
  return MOVEMENT_TYPE_LOOKUP[value];
}

export function parseInventorySearchParams(
  params: SearchParamsLike,
): InventoryUrlFilters {
  const rawTab = params.get("tab");
  const tab: InventoryTab = rawTab === "movements" ? "movements" : "levels";

  const rawWarehouseId = params.get("warehouseId")?.trim();
  const warehouseId =
    rawWarehouseId && rawWarehouseId.length > 0 ? rawWarehouseId : undefined;

  const rawVariantId = params.get("variantId")?.trim();
  const variantId =
    rawVariantId && rawVariantId.length > 0 ? rawVariantId : undefined;

  // Accept both ?search= and legacy ?sku= deep-links
  const rawSearch = (params.get("search") ?? params.get("sku"))?.trim();
  const search = rawSearch && rawSearch.length > 0 ? rawSearch : undefined;

  const hasLowStock = params.get("hasLowStock") === "true" ? true : undefined;
  const hasShortage = params.get("hasShortage") === "true" ? true : undefined;
  const movementType = parseMovementTypeParam(params.get("movementType"));

  return {
    tab,
    ...(warehouseId ? { warehouseId } : {}),
    ...(variantId ? { variantId } : {}),
    ...(search ? { search } : {}),
    ...(hasLowStock ? { hasLowStock } : {}),
    ...(hasShortage ? { hasShortage } : {}),
    ...(movementType ? { movementType } : {}),
  };
}

export function buildInventoryUrl(
  pathname: string,
  currentParams: SearchParamsLike,
  patch: InventoryUrlPatch,
): string {
  const next = new URLSearchParams(currentParams.toString());

  const applyString = (key: string, value: string | null | undefined) => {
    if (value === undefined) return;
    if (value === null || value.trim().length === 0) {
      next.delete(key);
    } else {
      next.set(key, value.trim());
    }
  };

  if (patch.tab !== undefined) {
    if (patch.tab === null || patch.tab === "levels") {
      next.delete("tab");
    } else {
      next.set("tab", patch.tab);
    }
  }

  applyString("warehouseId", patch.warehouseId);
  applyString("variantId", patch.variantId);
  if (patch.search !== undefined) {
    next.delete("sku");
  }
  applyString("search", patch.search);
  applyString("movementType", patch.movementType);

  if (patch.hasLowStock !== undefined) {
    if (patch.hasLowStock) {
      next.set("hasLowStock", "true");
    } else {
      next.delete("hasLowStock");
    }
  }

  if (patch.hasShortage !== undefined) {
    if (patch.hasShortage) {
      next.set("hasShortage", "true");
    } else {
      next.delete("hasShortage");
    }
  }

  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function countActiveInventoryFilters(
  filters: InventoryUrlFilters,
): number {
  let count = 0;
  if (filters.warehouseId) count += 1;
  if (filters.variantId) count += 1;
  if (filters.search) count += 1;
  if (filters.hasLowStock) count += 1;
  if (filters.hasShortage) count += 1;
  if (filters.movementType) count += 1;
  return count;
}

export function serializeInventoryFiltersKey(
  filters: InventoryUrlFilters,
): string {
  return JSON.stringify({
    tab: filters.tab,
    warehouseId: filters.warehouseId ?? null,
    variantId: filters.variantId ?? null,
    search: filters.search ?? null,
    hasLowStock: filters.hasLowStock ?? false,
    hasShortage: filters.hasShortage ?? false,
    movementType: filters.movementType ?? null,
  });
}

