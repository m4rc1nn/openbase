"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  ProductStatus,
  ProductStockStatus,
  ProductVariantKind,
  type Integration,
} from "@openbase/contracts";
import { AlertTriangle, Archive } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTablePageSizeSelect,
  DataTableToolbar,
  DEFAULT_TABLE_PAGE_SIZE,
  FilterChip,
  FilterOptionButton,
  resolveQueryLimit,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Button } from "@/components/ui/button";
import { prefetchProductsList } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import {
  countActiveProductFilters,
  type ProductsUrlFilters,
  type ProductsUrlPatch,
} from "./filters";

const STOCK_STATUS_OPTIONS: readonly ProductStockStatus[] = [
  ProductStockStatus.IN_STOCK,
  ProductStockStatus.LOW_STOCK,
  ProductStockStatus.OUT_OF_STOCK,
];

export interface ProductsToolbarProps {
  readonly filters: ProductsUrlFilters;
  readonly marketplaceIntegrations: readonly Integration[];
  readonly nearExpiryProductsCount?: number;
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
  nearExpiryProductsCount = 0,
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
  const queryClient = useQueryClient();

  const activeFilterCount = countActiveProductFilters(filters);

  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((i) => i.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allChannels");
  const stockStatusLabel = filters.stockStatus
    ? t(`stockStatus.${filters.stockStatus}`)
    : t("toolbar.allStock");

  const isAllActive = !filters.status;
  const isActivePill = filters.status === ProductStatus.ACTIVE;
  const isArchivedPill = filters.status === ProductStatus.ARCHIVED;
  const isNearExpiryActive = Boolean(filters.nearExpiryOnly);

  const panelFilterCount =
    (filters.stockStatus ? 1 : 0) + (filters.integrationId ? 1 : 0);

  const activeFilterChips =
    panelFilterCount > 0 ? (
      <>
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
      pills={
        <UnderlineTabBar
          ariaLabel={t("pageTitle")}
          className="[&>button:last-child]:ml-auto max-sm:[&>button]:px-1.5"
          items={[
            {
              id: "all",
              label: t("toolbar.pillAll"),
              active: isAllActive,
              onSelect: () => onFilterChange({ status: null }, "push"),
              onPrefetch: () =>
                prefetchProductsList(queryClient, {
                  ...filters,
                  status: undefined,
                  kind: ProductVariantKind.STANDARD,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
            {
              id: "active",
              label: t("toolbar.pillActive"),
              active: isActivePill,
              onSelect: () =>
                onFilterChange({ status: ProductStatus.ACTIVE }, "push"),
              onPrefetch: () =>
                prefetchProductsList(queryClient, {
                  ...filters,
                  status: ProductStatus.ACTIVE,
                  kind: ProductVariantKind.STANDARD,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
            {
              id: "archived",
              label: t("toolbar.pillArchive"),
              icon: <Archive aria-hidden="true" className="size-4" />,
              active: isArchivedPill,
              onSelect: () =>
                onFilterChange({ status: ProductStatus.ARCHIVED }, "push"),
              onPrefetch: () =>
                prefetchProductsList(queryClient, {
                  ...filters,
                  status: ProductStatus.ARCHIVED,
                  kind: ProductVariantKind.STANDARD,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
          ]}
        />
      }
      filterPanelActiveCount={panelFilterCount}
      activeFilterChips={activeFilterChips}
      filterPanel={
        <div className="space-y-4">
          <div className="space-y-2">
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
        <div className="flex flex-wrap items-center gap-2">
          {nearExpiryProductsCount > 0 || isNearExpiryActive ? (
            <Button
              type="button"
              size="sm"
              variant={isNearExpiryActive ? "secondary" : "outline"}
              aria-pressed={isNearExpiryActive}
              onClick={() =>
                onFilterChange(
                  { nearExpiryOnly: isNearExpiryActive ? null : true },
                  "push",
                )
              }
              className={cn(
                "h-10 gap-1.5 border-amber-500/40 bg-amber-500/10 text-amber-900 hover:bg-amber-500/20 dark:border-amber-400/35 dark:bg-amber-400/10 dark:text-amber-200",
                isNearExpiryActive && "ring-1 ring-amber-500/50",
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="size-3.5 text-amber-600 dark:text-amber-300"
              />
              <span className="tabular-nums">
                {t("toolbar.nearExpiryPill")}
                {nearExpiryProductsCount > 0
                  ? ` (${nearExpiryProductsCount})`
                  : ""}
              </span>
            </Button>
          ) : null}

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
        </div>
      }
    />
  );
}
