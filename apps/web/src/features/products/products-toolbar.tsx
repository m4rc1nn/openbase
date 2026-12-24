"use client";

import {
  ProductExpiryFilter,
  ProductStatus,
  ProductStockStatus,
  type Integration,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import {
  DataTablePageSizeSelect,
  DataTableToolbar,
  FilterChip,
  FilterOptionButton,
  type TablePageSizeSetting,
} from "@/components/data-table";
import type { StorageViewMode } from "@/stores/ui-store";
import {
  countActiveProductFilters,
  type ProductsUrlFilters,
  type ProductsUrlPatch,
} from "./filters";
import { StorageViewToggle } from "./storage-view-toggle";

const STOCK_STATUS_OPTIONS: readonly ProductStockStatus[] = [
  ProductStockStatus.IN_STOCK,
  ProductStockStatus.BELOW_MIN_ALERT,
  ProductStockStatus.LOW_STOCK,
  ProductStockStatus.OUT_OF_STOCK,
  ProductStockStatus.PLANNED_INCOMING,
];

const EXPIRY_FILTER_OPTIONS: readonly ProductExpiryFilter[] = [
  ProductExpiryFilter.NEAR_EXPIRY,
  ProductExpiryFilter.EXPIRED,
  ProductExpiryFilter.WITH_EXPIRY,
  ProductExpiryFilter.NO_EXPIRY,
];

export interface ProductsToolbarProps {
  readonly filters: ProductsUrlFilters;
  readonly marketplaceIntegrations: readonly Integration[];
  readonly nearExpiryProductsCount?: number;
  readonly viewMode?: StorageViewMode;
  readonly onViewModeChange?: (mode: StorageViewMode) => void;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly totalCount?: number;
  readonly loadedCount?: number;
  readonly isLoadingAll?: boolean;
  readonly reachedCap?: boolean;
  readonly onStopLoadingAll?: () => void;
  readonly onFilterChange: (
    patch: ProductsUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
  readonly onOpenCreate?: () => void;
}

export function ProductsToolbar({
  filters,
  marketplaceIntegrations,
  viewMode,
  onViewModeChange,
  pageSize,
  onPageSizeChange,
  totalCount,
  loadedCount,
  isLoadingAll,
  reachedCap,
  onStopLoadingAll,
  onFilterChange,
  onClearFilters,
}: ProductsToolbarProps) {
  const t = useTranslations("products");
  const tTable = useTranslations("dataTable");

  const activeFilterCount = countActiveProductFilters(filters);
  const effectiveExpiry =
    filters.expiryStatus ??
    (filters.nearExpiryOnly ? ProductExpiryFilter.NEAR_EXPIRY : undefined);

  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((i) => i.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allChannels");
  const statusLabel = filters.status
    ? t(`status.${filters.status}`)
    : t("toolbar.pillAll");
  const stockStatusLabel = filters.stockStatus
    ? t(`stockStatus.${filters.stockStatus}`)
    : t("toolbar.allStock");
  const expiryLabel = effectiveExpiry
    ? t(`expiryFilter.${effectiveExpiry}`)
    : t("expiryFilter.ALL");

  const panelFilterCount =
    (filters.status ? 1 : 0) +
    (effectiveExpiry ? 1 : 0) +
    (filters.stockStatus ? 1 : 0) +
    (filters.integrationId ? 1 : 0);

  const activeFilterChips =
    panelFilterCount > 0 ? (
      <>
        {filters.status ? (
          <FilterChip
            label={t("columns.status")}
            value={statusLabel}
            removeAriaLabel={tTable("removeFilter", { label: statusLabel })}
            onRemove={() => onFilterChange({ status: null }, "push")}
          />
        ) : null}

        {effectiveExpiry ? (
          <FilterChip
            label={t("expiryFilter.label")}
            value={expiryLabel}
            removeAriaLabel={tTable("removeFilter", { label: expiryLabel })}
            onRemove={() =>
              onFilterChange(
                { expiryStatus: null, nearExpiryOnly: null },
                "push",
              )
            }
          />
        ) : null}

        {filters.stockStatus ? (
          <FilterChip
            label={t("toolbar.stockLabel")}
            value={stockStatusLabel}
            removeAriaLabel={tTable("removeFilter", {
              label: stockStatusLabel,
            })}
            onRemove={() => onFilterChange({ stockStatus: null }, "push")}
          />
        ) : null}

        {filters.integrationId ? (
          <FilterChip
            label={t("toolbar.channelLabel")}
            value={integrationLabel}
            removeAriaLabel={tTable("removeFilter", {
              label: integrationLabel,
            })}
            onRemove={() => onFilterChange({ integrationId: null }, "push")}
          />
        ) : null}
      </>
    ) : undefined;

  return (
    <DataTableToolbar
      searchValue={filters.search ?? ""}
      onSearchChange={(value) =>
        onFilterChange({ search: value || null }, "replace")
      }
      searchPlaceholder={t("searchPlaceholder")}
      searchAriaLabel={t("searchPlaceholder")}
      activeFilterCount={activeFilterCount}
      onClearFilters={onClearFilters}
      filterPanelActiveCount={panelFilterCount}
      activeFilterChips={activeFilterChips}
      filterPanel={
        <div className="space-y-4">
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-foreground">
              {t("columns.status")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <FilterOptionButton
                label={t("toolbar.pillAll")}
                selected={!filters.status}
                onClick={() => onFilterChange({ status: null }, "push")}
              />
              <FilterOptionButton
                label={t("statusActive")}
                selected={filters.status === ProductStatus.ACTIVE}
                onClick={() =>
                  onFilterChange(
                    {
                      status:
                        filters.status === ProductStatus.ACTIVE
                          ? null
                          : ProductStatus.ACTIVE,
                    },
                    "push",
                  )
                }
              />
              <FilterOptionButton
                label={t("statusArchived")}
                selected={filters.status === ProductStatus.ARCHIVED}
                onClick={() =>
                  onFilterChange(
                    {
                      status:
                        filters.status === ProductStatus.ARCHIVED
                          ? null
                          : ProductStatus.ARCHIVED,
                    },
                    "push",
                  )
                }
              />
            </div>
          </div>

          <div className="space-y-2 border-t pt-3.5">
            <span className="block text-xs font-semibold text-foreground">
              {t("expiryFilter.label")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <FilterOptionButton
                label={t("expiryFilter.ALL")}
                selected={!effectiveExpiry}
                onClick={() =>
                  onFilterChange(
                    { expiryStatus: null, nearExpiryOnly: null },
                    "push",
                  )
                }
              />
              {EXPIRY_FILTER_OPTIONS.map((option) => (
                <FilterOptionButton
                  key={option}
                  label={t(`expiryFilter.${option}`)}
                  selected={effectiveExpiry === option}
                  onClick={() =>
                    onFilterChange(
                      {
                        expiryStatus:
                          effectiveExpiry === option ? null : option,
                        nearExpiryOnly: null,
                      },
                      "push",
                    )
                  }
                />
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t pt-3.5">
            <span className="block text-xs font-semibold text-foreground">
              {t("toolbar.stockLabel")}
            </span>
            <div
              role="group"
              aria-label={t("toolbar.stockStatusAriaLabel")}
              className="flex flex-wrap gap-1.5"
            >
              <FilterOptionButton
                label={t("toolbar.allStock")}
                selected={!filters.stockStatus}
                onClick={() => onFilterChange({ stockStatus: null }, "push")}
              />
              {STOCK_STATUS_OPTIONS.map((stockStatus) => (
                <FilterOptionButton
                  key={stockStatus}
                  label={t(`stockStatus.${stockStatus}`)}
                  selected={filters.stockStatus === stockStatus}
                  onClick={() =>
                    onFilterChange(
                      {
                        stockStatus:
                          filters.stockStatus === stockStatus
                            ? null
                            : stockStatus,
                      },
                      "push",
                    )
                  }
                />
              ))}
            </div>
          </div>

          {marketplaceIntegrations.length > 0 ? (
            <div className="space-y-2 border-t pt-3.5">
              <span className="block text-xs font-semibold text-foreground">
                {t("toolbar.channelLabel")}
              </span>
              <div
                role="group"
                aria-label={t("toolbar.channelAriaLabel")}
                className="flex flex-wrap gap-1.5"
              >
                <FilterOptionButton
                  label={t("toolbar.allChannels")}
                  selected={!filters.integrationId}
                  onClick={() =>
                    onFilterChange({ integrationId: null }, "push")
                  }
                />
                {marketplaceIntegrations.map((int) => (
                  <FilterOptionButton
                    key={int.id}
                    label={int.name}
                    selected={filters.integrationId === int.id}
                    onClick={() =>
                      onFilterChange(
                        {
                          integrationId:
                            filters.integrationId === int.id ? null : int.id,
                        },
                        "push",
                      )
                    }
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      }
      trailingMeta={
        <div className="flex flex-wrap items-center gap-3">
          {pageSize !== undefined && onPageSizeChange ? (
            <DataTablePageSizeSelect
              value={pageSize}
              onChange={onPageSizeChange}
              totalCount={totalCount}
              loadedCount={loadedCount}
              isLoadingAll={isLoadingAll}
              reachedCap={reachedCap}
              onStopLoadingAll={onStopLoadingAll}
            />
          ) : null}
          {viewMode && onViewModeChange ? (
            <StorageViewToggle value={viewMode} onChange={onViewModeChange} />
          ) : null}
        </div>
      }
    />
  );
}
