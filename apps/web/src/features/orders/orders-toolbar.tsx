"use client";

import { useMemo, type ReactNode } from "react";
import {
  IntegrationType,
  OrderStatus,
  OrderStatusGroup,
  PaymentStatus,
  type IntegrationSummary,
  type OrderTabCounts,
} from "@openbase/contracts";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTablePageSizeSelect,
  DataTableToolbar,
  FilterChip,
  FilterOptionButton,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { Input } from "@/components/ui/input";
import { isApiProblemError } from "@/lib/api/errors";
import { useHumanError } from "@/lib/api/use-human-error";
import type { OrdersViewMode } from "@/stores/ui-store";
import {
  countActiveOrderFilters,
  formatLocalCalendarDate,
  type OrdersUrlFilters,
  type OrdersUrlPatch,
} from "./filters";
import { OrdersViewToggle } from "./orders-view-toggle";

const PAYMENT_STATUS_OPTIONS: readonly PaymentStatus[] = [
  PaymentStatus.PAID,
  PaymentStatus.UNPAID,
  PaymentStatus.CASH_ON_DELIVERY,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

interface TaskTabDefinition {
  readonly id:
    | "toShip"
    | "unpaid"
    | "dispatched"
    | "delivered"
    | "cancelledReturned"
    | "all";
  readonly group: OrderStatusGroup | null;
  readonly countKey: keyof OrderTabCounts;
}

const TASK_TABS: readonly TaskTabDefinition[] = [
  { id: "toShip", group: OrderStatusGroup.TO_SHIP, countKey: "toShip" },
  { id: "unpaid", group: OrderStatusGroup.UNPAID, countKey: "unpaid" },
  {
    id: "dispatched",
    group: OrderStatusGroup.DISPATCHED,
    countKey: "dispatched",
  },
  {
    id: "delivered",
    group: OrderStatusGroup.DELIVERED,
    countKey: "delivered",
  },
  {
    id: "cancelledReturned",
    group: OrderStatusGroup.CANCELLED_RETURNED,
    countKey: "cancelledReturned",
  },
  { id: "all", group: null, countKey: "all" },
];

function resolveActiveTabId(
  filters: OrdersUrlFilters,
): TaskTabDefinition["id"] | null {
  if (filters.status) {
    if (filters.status === OrderStatus.NEW) return "unpaid";
    if (filters.status === OrderStatus.DISPATCHED) return "dispatched";
    if (filters.status === OrderStatus.DELIVERED) return "delivered";
    return null;
  }
  switch (filters.statusGroup) {
    case OrderStatusGroup.TO_SHIP:
      return "toShip";
    case OrderStatusGroup.UNPAID:
      return "unpaid";
    case OrderStatusGroup.DISPATCHED:
      return "dispatched";
    case OrderStatusGroup.DELIVERED:
      return "delivered";
    case OrderStatusGroup.CANCELLED_RETURNED:
      return "cancelledReturned";
    default:
      return "all";
  }
}

export interface OrdersToolbarProps {
  readonly filters: OrdersUrlFilters;
  readonly counts?: OrderTabCounts;
  readonly integrations: readonly IntegrationSummary[];
  readonly integrationsError: Error | null;
  readonly actions?: ReactNode;
  readonly viewMode?: OrdersViewMode;
  readonly onViewModeChange?: (mode: OrdersViewMode) => void;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly totalCount?: number;
  readonly loadedCount?: number;
  readonly isLoadingAll?: boolean;
  readonly reachedCap?: boolean;
  readonly onStopLoadingAll?: () => void;
  readonly onFilterChange: (
    patch: OrdersUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
}

export function OrdersToolbar({
  filters,
  counts,
  integrations,
  integrationsError,
  actions,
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
}: OrdersToolbarProps) {
  const t = useTranslations("orders");
  const tTable = useTranslations("dataTable");
  const { presentError } = useHumanError();

  const isIntegrationsForbidden =
    isApiProblemError(integrationsError) &&
    (integrationsError.status === 401 || integrationsError.status === 403);

  const showIntegrationsError =
    Boolean(integrationsError) && !isIntegrationsForbidden;

  const activeFilterCount = countActiveOrderFilters(filters);
  const activeTabId = resolveActiveTabId(filters);

  const paymentStatusLabel = filters.paymentStatus
    ? t(`paymentStatus.${filters.paymentStatus}`)
    : t("toolbar.allPayments");
  const marketplaceIntegrations = useMemo(
    () =>
      integrations.filter((item) => item.type === IntegrationType.MARKETPLACE),
    [integrations],
  );
  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((item) => item.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allIntegrations");

  const datePresets = useMemo(() => {
    const today = new Date();
    const todayStr = formatLocalCalendarDate(today);

    const yesterday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - 1,
    );
    const yesterdayStr = formatLocalCalendarDate(yesterday);

    const sevenDaysAgo = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - 6,
    );
    const sevenDaysStr = formatLocalCalendarDate(sevenDaysAgo);

    return [
      { id: "today", from: todayStr, to: todayStr },
      { id: "yesterday", from: yesterdayStr, to: yesterdayStr },
      { id: "last7Days", from: sevenDaysStr, to: todayStr },
    ] as const;
  }, []);

  const hasDateFilter = Boolean(filters.createdFrom || filters.createdTo);
  const hasStatusFilter = Boolean(filters.status || filters.statusGroup);
  const statusChipLabel = filters.status
    ? t(`status.${filters.status}`)
    : activeTabId && activeTabId !== "all"
      ? t(`toolbar.tabs.${activeTabId}`)
      : null;
  const panelFilterCount =
    (hasStatusFilter ? 1 : 0) +
    (filters.paymentStatus ? 1 : 0) +
    (filters.integrationId ? 1 : 0) +
    (hasDateFilter ? 1 : 0);

  const matchingPreset = datePresets.find(
    (preset) =>
      filters.createdFrom === preset.from && filters.createdTo === preset.to,
  );
  const dateChipLabel = matchingPreset
    ? t(`toolbar.datePresets.${matchingPreset.id}`)
    : `${filters.createdFrom ?? "…"} – ${filters.createdTo ?? "…"}`;

  const activeFilterChips =
    panelFilterCount > 0 ? (
      <>
        {hasStatusFilter && statusChipLabel ? (
          <FilterChip
            label={t("table.columns.status")}
            value={statusChipLabel}
            removeAriaLabel={tTable("removeFilter", {
              label: statusChipLabel,
            })}
            onRemove={() =>
              onFilterChange({ status: null, statusGroup: null }, "push")
            }
          />
        ) : null}

        {filters.paymentStatus ? (
          <FilterChip
            label={t("toolbar.paymentLabel")}
            value={paymentStatusLabel}
            removeAriaLabel={tTable("removeFilter", {
              label: paymentStatusLabel,
            })}
            onRemove={() => onFilterChange({ paymentStatus: null }, "push")}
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

        {hasDateFilter ? (
          <FilterChip
            label={t("toolbar.dateRangeLabel")}
            value={dateChipLabel}
            removeAriaLabel={tTable("removeFilter", { label: dateChipLabel })}
            onRemove={() =>
              onFilterChange({ createdFrom: null, createdTo: null }, "push")
            }
          />
        ) : null}
      </>
    ) : undefined;

  const viewToggle =
    viewMode && onViewModeChange ? (
      <OrdersViewToggle value={viewMode} onChange={onViewModeChange} />
    ) : null;

  return (
    <div className="space-y-3">
      <DataTableToolbar
        searchValue={filters.search ?? ""}
        onSearchChange={(value) =>
          onFilterChange({ search: value || null }, "replace")
        }
        searchPlaceholder={t("toolbar.searchPlaceholder")}
        searchAriaLabel={t("toolbar.searchAriaLabel")}
        activeFilterCount={activeFilterCount}
        onClearFilters={onClearFilters}
        actions={actions}
        filterPanelActiveCount={panelFilterCount}
        activeFilterChips={activeFilterChips}
        filterPanel={
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-foreground">
                {t("table.columns.status")}
              </span>
              <div
                role="group"
                aria-label={t("toolbar.taskTabsAria")}
                className="flex flex-wrap gap-1.5"
              >
                {TASK_TABS.map((tab) => {
                  const count = counts?.[tab.countKey];
                  const baseLabel = t(`toolbar.tabs.${tab.id}`);
                  const label =
                    count !== undefined ? `${baseLabel} (${count})` : baseLabel;
                  return (
                    <FilterOptionButton
                      key={tab.id}
                      label={label}
                      selected={activeTabId === tab.id}
                      onClick={() =>
                        onFilterChange(
                          { status: null, statusGroup: tab.group },
                          "push",
                        )
                      }
                    />
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 border-t pt-3.5">
              <span className="block text-xs font-semibold text-foreground">
                {t("toolbar.dateRangeLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {datePresets.map((preset) => {
                  const isSelected =
                    filters.createdFrom === preset.from &&
                    filters.createdTo === preset.to;
                  return (
                    <FilterOptionButton
                      key={preset.id}
                      label={t(`toolbar.datePresets.${preset.id}`)}
                      selected={isSelected}
                      onClick={() =>
                        onFilterChange(
                          isSelected
                            ? { createdFrom: null, createdTo: null }
                            : {
                                createdFrom: preset.from,
                                createdTo: preset.to,
                              },
                          "push",
                        )
                      }
                    />
                  );
                })}
              </div>
              <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="orders-filter-created-from"
                    className="block text-[11px] font-medium text-muted-foreground"
                  >
                    {t("toolbar.dateFromLabel")}
                  </label>
                  <Input
                    id="orders-filter-created-from"
                    type="date"
                    aria-label={t("toolbar.createdFromAriaLabel")}
                    value={filters.createdFrom ?? ""}
                    onChange={(event) =>
                      onFilterChange(
                        { createdFrom: event.target.value || null },
                        "push",
                      )
                    }
                    className="h-8 w-full text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="orders-filter-created-to"
                    className="block text-[11px] font-medium text-muted-foreground"
                  >
                    {t("toolbar.dateToLabel")}
                  </label>
                  <Input
                    id="orders-filter-created-to"
                    type="date"
                    aria-label={t("toolbar.createdToAriaLabel")}
                    value={filters.createdTo ?? ""}
                    onChange={(event) =>
                      onFilterChange(
                        { createdTo: event.target.value || null },
                        "push",
                      )
                    }
                    className="h-8 w-full text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2 border-t pt-3.5">
              <span className="block text-xs font-semibold text-foreground">
                {t("toolbar.paymentLabel")}
              </span>
              <div
                role="group"
                aria-label={t("toolbar.paymentAriaLabel")}
                className="flex flex-wrap gap-1.5"
              >
                <FilterOptionButton
                  label={t("toolbar.allPayments")}
                  selected={!filters.paymentStatus}
                  onClick={() =>
                    onFilterChange({ paymentStatus: null }, "push")
                  }
                />
                {PAYMENT_STATUS_OPTIONS.map((paymentStatus) => (
                  <FilterOptionButton
                    key={paymentStatus}
                    label={t(`paymentStatus.${paymentStatus}`)}
                    selected={filters.paymentStatus === paymentStatus}
                    onClick={() =>
                      onFilterChange(
                        {
                          paymentStatus:
                            filters.paymentStatus === paymentStatus
                              ? null
                              : paymentStatus,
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
                  aria-label={t("toolbar.integrationAriaLabel")}
                  className="flex flex-wrap gap-1.5"
                >
                  <FilterOptionButton
                    label={t("toolbar.allIntegrations")}
                    selected={!filters.integrationId}
                    onClick={() =>
                      onFilterChange({ integrationId: null }, "push")
                    }
                  />
                  {marketplaceIntegrations.map((integration) => (
                    <FilterOptionButton
                      key={integration.id}
                      label={integration.name}
                      selected={filters.integrationId === integration.id}
                      onClick={() =>
                        onFilterChange(
                          {
                            integrationId:
                              filters.integrationId === integration.id
                                ? null
                                : integration.id,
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
          viewToggle || (pageSize !== undefined && onPageSizeChange) ? (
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
              {viewToggle}
            </div>
          ) : null
        }
      />

      {showIntegrationsError ? (
        <div
          role="status"
          className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" />
          <span>
            {t("toolbar.integrationsUnavailable", {
              reason: presentError(integrationsError, {
                operationKind: "read",
              }).description,
            })}
          </span>
        </div>
      ) : null}
    </div>
  );
}
