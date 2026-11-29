"use client";

import { InventoryMovementType, type Warehouse } from "@openbase/contracts";
import { Building2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableToolbar } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  countActiveInventoryFilters,
  parseMovementTypeParam,
  type InventoryUrlFilters,
  type InventoryUrlPatch,
} from "./filters";

const ALL_VALUE = "__all__";

const MOVEMENT_TYPE_OPTIONS: readonly InventoryMovementType[] = [
  InventoryMovementType.RECEIPT,
  InventoryMovementType.ADJUSTMENT,
  InventoryMovementType.RESERVATION,
  InventoryMovementType.RELEASE,
  InventoryMovementType.DISPATCH,
  InventoryMovementType.RETURN,
];

export interface InventoryToolbarProps {
  readonly filters: InventoryUrlFilters;
  readonly warehouses: readonly Warehouse[];
  readonly onFilterChange: (
    patch: InventoryUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
  readonly onOpenWarehouses: () => void;
}

export function InventoryToolbar({
  filters,
  warehouses,
  onFilterChange,
  onClearFilters,
  onOpenWarehouses,
}: InventoryToolbarProps) {
  const t = useTranslations("inventory");

  const activeFilterCount = countActiveInventoryFilters(filters);
  const selectedWarehouse = filters.warehouseId
    ? warehouses.find((wh) => wh.id === filters.warehouseId)
    : undefined;
  const warehouseLabel = selectedWarehouse
    ? `${selectedWarehouse.code} — ${selectedWarehouse.name}`
    : t("allWarehouses");
  const movementTypeLabel = filters.movementType
    ? t(`movementType.${filters.movementType}`)
    : t("toolbar.allMovementTypes");

  return (
    <DataTableToolbar
      searchValue={
        filters.tab === "levels" ? (filters.search ?? "") : undefined
      }
      onSearchChange={
        filters.tab === "levels"
          ? (value) => onFilterChange({ search: value || null }, "replace")
          : undefined
      }
      searchPlaceholder={t("skuPlaceholder")}
      searchAriaLabel={t("skuPlaceholder")}
      activeFilterCount={activeFilterCount}
      onClearFilters={onClearFilters}
      pills={
        <>
          <Button
            type="button"
            size="sm"
            variant={filters.tab === "levels" ? "default" : "outline"}
            onClick={() => onFilterChange({ tab: "levels" }, "push")}
          >
            {t("levelsTab")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filters.tab === "movements" ? "default" : "outline"}
            onClick={() => onFilterChange({ tab: "movements" }, "push")}
          >
            {t("movementsTab")}
          </Button>

          {filters.tab === "levels" ? (
            <>
              <Button
                type="button"
                size="sm"
                variant={filters.hasLowStock ? "default" : "outline"}
                onClick={() =>
                  onFilterChange(
                    { hasLowStock: !filters.hasLowStock || null },
                    "push",
                  )
                }
              >
                {t("lowStockOnly")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={filters.hasShortage ? "destructive" : "outline"}
                onClick={() =>
                  onFilterChange(
                    { hasShortage: !filters.hasShortage || null },
                    "push",
                  )
                }
              >
                {t("toolbar.shortageOnly")}
              </Button>
            </>
          ) : null}
        </>
      }
      actions={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onOpenWarehouses}
        >
          <Building2 aria-hidden="true" className="size-3.5" />
          <span>{t("toolbar.manageWarehouses")}</span>
        </Button>
      }
      filters={
        <>
          <Select
            value={filters.warehouseId ?? ALL_VALUE}
            onValueChange={(value) => {
              const next = value === null || value === ALL_VALUE ? null : value;
              onFilterChange({ warehouseId: next }, "push");
            }}
          >
            <SelectTrigger
              aria-label={t("toolbar.warehouseAriaLabel")}
              className="w-48"
            >
              <SelectValue>{warehouseLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>{t("allWarehouses")}</SelectItem>
              {warehouses.map((wh) => (
                <SelectItem key={wh.id} value={wh.id}>
                  {wh.code} — {wh.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {filters.tab === "movements" ? (
            <Select
              value={filters.movementType ?? ALL_VALUE}
              onValueChange={(value) => {
                const parsed =
                  value === null || value === ALL_VALUE
                    ? null
                    : (parseMovementTypeParam(value) ?? null);
                onFilterChange({ movementType: parsed }, "push");
              }}
            >
              <SelectTrigger
                aria-label={t("toolbar.movementTypeAriaLabel")}
                className="w-44"
              >
                <SelectValue>{movementTypeLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("toolbar.allMovementTypes")}
                </SelectItem>
                {MOVEMENT_TYPE_OPTIONS.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`movementType.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </>
      }
    />
  );
}
