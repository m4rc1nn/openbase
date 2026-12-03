"use client";

import {
  ProductStatus,
  ProductStockStatus,
  type Integration,
} from "@openbase/contracts";
import { AlertTriangle, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableToolbar } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  countActiveProductFilters,
  parseProductStatusParam,
  parseProductStockStatusParam,
  type ProductsUrlFilters,
  type ProductsUrlPatch,
} from "./filters";

const ALL_VALUE = "__all__";

const PRODUCT_STATUS_OPTIONS: readonly ProductStatus[] = [
  ProductStatus.ACTIVE,
  ProductStatus.ARCHIVED,
];

const STOCK_STATUS_OPTIONS: readonly ProductStockStatus[] = [
  ProductStockStatus.IN_STOCK,
  ProductStockStatus.LOW_STOCK,
  ProductStockStatus.OUT_OF_STOCK,
];

export interface ProductsToolbarProps {
  readonly filters: ProductsUrlFilters;
  readonly marketplaceIntegrations: readonly Integration[];
  readonly nearExpiryProductsCount?: number;
  readonly onFilterChange: (
    patch: ProductsUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
  readonly onOpenCreate: () => void;
}

export function ProductsToolbar({
  filters,
  marketplaceIntegrations,
  nearExpiryProductsCount = 0,
  onFilterChange,
  onClearFilters,
  onOpenCreate,
}: ProductsToolbarProps) {
  const t = useTranslations("products");

  const activeFilterCount = countActiveProductFilters(filters);

  const statusLabel = filters.status
    ? t(`status.${filters.status}`)
    : t("allStatuses");
  const stockStatusLabel = filters.stockStatus
    ? t(`stockStatus.${filters.stockStatus}`)
    : t("toolbar.allStock");
  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((i) => i.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allChannels");

  const isAllActive =
    !filters.status && !filters.stockStatus && !filters.nearExpiryOnly;
  const isActivePill =
    filters.status === ProductStatus.ACTIVE &&
    !filters.stockStatus &&
    !filters.nearExpiryOnly;
  const isLowStockPill = filters.stockStatus === ProductStockStatus.LOW_STOCK;
  const isOutOfStockPill =
    filters.stockStatus === ProductStockStatus.OUT_OF_STOCK;
  const isNearExpiryPill = Boolean(filters.nearExpiryOnly);
  const isArchivedPill = filters.status === ProductStatus.ARCHIVED;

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
        <>
          <Button
            type="button"
            size="sm"
            variant={isAllActive ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                { status: null, stockStatus: null, nearExpiryOnly: null },
                "push",
              )
            }
          >
            {t("toolbar.pillAll")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isActivePill ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                {
                  status: ProductStatus.ACTIVE,
                  stockStatus: null,
                  nearExpiryOnly: null,
                },
                "push",
              )
            }
          >
            {t("statusActive")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isLowStockPill ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                {
                  stockStatus:
                    filters.stockStatus === ProductStockStatus.LOW_STOCK
                      ? null
                      : ProductStockStatus.LOW_STOCK,
                },
                "push",
              )
            }
          >
            {t("stockStatus.LOW_STOCK")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isOutOfStockPill ? "destructive" : "outline"}
            onClick={() =>
              onFilterChange(
                {
                  stockStatus:
                    filters.stockStatus === ProductStockStatus.OUT_OF_STOCK
                      ? null
                      : ProductStockStatus.OUT_OF_STOCK,
                },
                "push",
              )
            }
          >
            {t("stockStatus.OUT_OF_STOCK")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isNearExpiryPill ? "default" : "outline"}
            className={cn(
              !isNearExpiryPill &&
                nearExpiryProductsCount > 0 &&
                "border-amber-500/50 text-amber-700 hover:bg-amber-500/10 dark:border-amber-400/40 dark:text-amber-300",
            )}
            onClick={() =>
              onFilterChange(
                {
                  nearExpiryOnly: filters.nearExpiryOnly ? null : true,
                },
                "push",
              )
            }
          >
            <AlertTriangle aria-hidden="true" className="size-3.5" />
            <span>{t("toolbar.nearExpiryPill")}</span>
            {nearExpiryProductsCount > 0 ? (
              <Badge
                variant={isNearExpiryPill ? "secondary" : "outline"}
                className="ml-0.5 px-1.5 py-0 text-[10px] tabular-nums"
              >
                {nearExpiryProductsCount}
              </Badge>
            ) : null}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isArchivedPill ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                {
                  status: ProductStatus.ARCHIVED,
                  stockStatus: null,
                  nearExpiryOnly: null,
                },
                "push",
              )
            }
          >
            {t("statusArchived")}
          </Button>
        </>
      }
      actions={
        <Button type="button" size="sm" onClick={onOpenCreate}>
          <Plus aria-hidden="true" className="size-3.5" />
          <span>{t("createButton")}</span>
        </Button>
      }
      filters={
        <>
          <Select
            value={filters.status ?? ALL_VALUE}
            onValueChange={(value) => {
              const parsed =
                value === null || value === ALL_VALUE
                  ? null
                  : (parseProductStatusParam(value) ?? null);
              onFilterChange({ status: parsed }, "push");
            }}
          >
            <SelectTrigger
              aria-label={t("toolbar.statusAriaLabel")}
              className="w-40"
            >
              <SelectValue>{statusLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>{t("allStatuses")}</SelectItem>
              {PRODUCT_STATUS_OPTIONS.map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`status.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={filters.stockStatus ?? ALL_VALUE}
            onValueChange={(value) => {
              const parsed =
                value === null || value === ALL_VALUE
                  ? null
                  : (parseProductStockStatusParam(value) ?? null);
              onFilterChange({ stockStatus: parsed }, "push");
            }}
          >
            <SelectTrigger
              aria-label={t("toolbar.stockStatusAriaLabel")}
              className="w-44"
            >
              <SelectValue>{stockStatusLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>{t("toolbar.allStock")}</SelectItem>
              {STOCK_STATUS_OPTIONS.map((stockStatus) => (
                <SelectItem key={stockStatus} value={stockStatus}>
                  {t(`stockStatus.${stockStatus}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {marketplaceIntegrations.length > 0 ? (
            <Select
              value={filters.integrationId ?? ALL_VALUE}
              onValueChange={(value) => {
                const next =
                  value === null || value === ALL_VALUE ? null : value;
                onFilterChange({ integrationId: next }, "push");
              }}
            >
              <SelectTrigger
                aria-label={t("toolbar.channelAriaLabel")}
                className="w-44"
              >
                <SelectValue>{integrationLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("toolbar.allChannels")}
                </SelectItem>
                {marketplaceIntegrations.map((int) => (
                  <SelectItem key={int.id} value={int.id}>
                    {int.name}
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
