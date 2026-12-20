"use client";

import {
  ProductStatus,
  ProductStockStatus,
  type Integration,
} from "@openbase/contracts";
import { AlertTriangle, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableToolbar } from "@/components/data-table";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  countActiveProductFilters,
  type ProductsUrlFilters,
  type ProductsUrlPatch,
} from "./filters";

const ALL_VALUE = "__all__";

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
  const isInStockPill =
    filters.stockStatus === ProductStockStatus.IN_STOCK &&
    !filters.status &&
    !filters.nearExpiryOnly;
  const isLowStockPill =
    filters.stockStatus === ProductStockStatus.LOW_STOCK &&
    !filters.status &&
    !filters.nearExpiryOnly;
  const isOutOfStockPill =
    filters.stockStatus === ProductStockStatus.OUT_OF_STOCK &&
    !filters.status &&
    !filters.nearExpiryOnly;
  const isNearExpiryPill =
    Boolean(filters.nearExpiryOnly) && !filters.status && !filters.stockStatus;
  const isArchivedPill =
    filters.status === ProductStatus.ARCHIVED &&
    !filters.stockStatus &&
    !filters.nearExpiryOnly;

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
          items={[
            {
              id: "all",
              label: t("toolbar.pillAll"),
              active: isAllActive,
              onSelect: () =>
                onFilterChange(
                  {
                    status: null,
                    stockStatus: null,
                    nearExpiryOnly: null,
                  },
                  "push",
                ),
            },
            {
              id: "active",
              label: t("statusActive"),
              active: isActivePill,
              onSelect: () =>
                onFilterChange(
                  {
                    status: ProductStatus.ACTIVE,
                    stockStatus: null,
                    nearExpiryOnly: null,
                  },
                  "push",
                ),
            },
            {
              id: "in-stock",
              label: t("stockStatus.IN_STOCK"),
              active: isInStockPill,
              onSelect: () =>
                onFilterChange(
                  {
                    status: null,
                    nearExpiryOnly: null,
                    stockStatus: isInStockPill
                      ? null
                      : ProductStockStatus.IN_STOCK,
                  },
                  "push",
                ),
            },
            {
              id: "low-stock",
              label: t("stockStatus.LOW_STOCK"),
              active: isLowStockPill,
              onSelect: () =>
                onFilterChange(
                  {
                    status: null,
                    nearExpiryOnly: null,
                    stockStatus: isLowStockPill
                      ? null
                      : ProductStockStatus.LOW_STOCK,
                  },
                  "push",
                ),
            },
            {
              id: "out-of-stock",
              label: t("stockStatus.OUT_OF_STOCK"),
              active: isOutOfStockPill,
              tone: "danger",
              onSelect: () =>
                onFilterChange(
                  {
                    status: null,
                    nearExpiryOnly: null,
                    stockStatus: isOutOfStockPill
                      ? null
                      : ProductStockStatus.OUT_OF_STOCK,
                  },
                  "push",
                ),
            },
            {
              id: "near-expiry",
              label: t("toolbar.nearExpiryPill"),
              count:
                nearExpiryProductsCount > 0
                  ? nearExpiryProductsCount
                  : undefined,
              active: isNearExpiryPill,
              tone: "warning",
              icon: <AlertTriangle aria-hidden="true" className="size-3.5" />,
              onSelect: () =>
                onFilterChange(
                  {
                    status: null,
                    stockStatus: null,
                    nearExpiryOnly: isNearExpiryPill ? null : true,
                  },
                  "push",
                ),
            },
            {
              id: "archived",
              label: t("statusArchived"),
              active: isArchivedPill,
              onSelect: () =>
                onFilterChange(
                  {
                    status: ProductStatus.ARCHIVED,
                    stockStatus: null,
                    nearExpiryOnly: null,
                  },
                  "push",
                ),
            },
          ]}
        />
      }
      actions={
        <Button type="button" size="sm" onClick={onOpenCreate}>
          <Plus aria-hidden="true" className="size-3.5" />
          <span>{t("createButton")}</span>
        </Button>
      }
      filters={
        marketplaceIntegrations.length > 0 ? (
          <Select
            value={filters.integrationId ?? ALL_VALUE}
            onValueChange={(value) => {
              const next = value === null || value === ALL_VALUE ? null : value;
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
        ) : undefined
      }
    />
  );
}
