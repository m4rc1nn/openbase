"use client";

import { useMemo, useSyncExternalStore, type ReactNode } from "react";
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
import { DataTableToolbar } from "@/components/data-table";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isApiProblemError } from "@/lib/api/errors";
import { getOperatorTimeZone } from "@/lib/formatters";
import type { OrdersViewMode } from "@/stores/ui-store";
import {
  countActiveOrderFilters,
  formatLocalCalendarDate,
  parsePaymentStatusParam,
  type OrdersUrlFilters,
  type OrdersUrlPatch,
} from "./filters";
import { OrdersViewToggle } from "./orders-view-toggle";

const ALL_VALUE = "__all__";
const emptySubscribe = (): (() => void) => () => {};

function useOperatorTimeZone(): string | null {
  return useSyncExternalStore(emptySubscribe, getOperatorTimeZone, () => null);
}

const PAYMENT_STATUS_OPTIONS: readonly PaymentStatus[] = [
  PaymentStatus.UNPAID,
  PaymentStatus.PAID,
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
  onFilterChange,
  onClearFilters,
}: OrdersToolbarProps) {
  const t = useTranslations("orders");

  const isIntegrationsForbidden =
    isApiProblemError(integrationsError) &&
    (integrationsError.status === 401 || integrationsError.status === 403);

  const showIntegrationsError =
    Boolean(integrationsError) && !isIntegrationsForbidden;

  const activeFilterCount = countActiveOrderFilters(filters);
  const timeZone = useOperatorTimeZone();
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

  const toolbarActions =
    viewMode && onViewModeChange ? (
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        <OrdersViewToggle value={viewMode} onChange={onViewModeChange} />
      </div>
    ) : (
      actions
    );

  return (
    <div className="space-y-2.5">
      <DataTableToolbar
        searchValue={filters.search ?? ""}
        onSearchChange={(value) =>
          onFilterChange({ search: value || null }, "replace")
        }
        searchPlaceholder={t("toolbar.searchPlaceholder")}
        searchAriaLabel={t("toolbar.searchAriaLabel")}
        activeFilterCount={activeFilterCount}
        onClearFilters={onClearFilters}
        actions={toolbarActions}
        pills={
          <UnderlineTabBar
            ariaLabel={t("toolbar.taskTabsAria")}
            items={TASK_TABS.map((tab) => ({
              id: tab.id,
              label: t(`toolbar.tabs.${tab.id}`),
              count: counts?.[tab.countKey],
              active: activeTabId === tab.id,
              onSelect: () =>
                onFilterChange(
                  { status: null, statusGroup: tab.group },
                  "push",
                ),
            }))}
            trailing={
              filters.status && activeTabId === null ? (
                <Badge variant="secondary" className="h-7 px-2.5 text-xs">
                  {t(`status.${filters.status}`)}
                </Badge>
              ) : undefined
            }
          />
        }
        filters={
          <>
            <Select
              value={filters.paymentStatus ?? ALL_VALUE}
              onValueChange={(value) => {
                const parsed =
                  value === null || value === ALL_VALUE
                    ? null
                    : (parsePaymentStatusParam(value) ?? null);
                onFilterChange({ paymentStatus: parsed }, "push");
              }}
            >
              <SelectTrigger
                aria-label={t("toolbar.paymentAriaLabel")}
                className="w-44"
              >
                <SelectValue>{paymentStatusLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("toolbar.allPayments")}
                </SelectItem>
                {PAYMENT_STATUS_OPTIONS.map((paymentStatus) => (
                  <SelectItem key={paymentStatus} value={paymentStatus}>
                    {t(`paymentStatus.${paymentStatus}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {marketplaceIntegrations.length > 0 ? (
              <Select
                value={filters.integrationId ?? ALL_VALUE}
                onValueChange={(value) => {
                  const nextValue =
                    value === null || value === ALL_VALUE ? null : value;
                  onFilterChange({ integrationId: nextValue }, "push");
                }}
              >
                <SelectTrigger
                  aria-label={t("toolbar.integrationAriaLabel")}
                  className="w-44"
                >
                  <SelectValue>{integrationLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>
                    {t("toolbar.allIntegrations")}
                  </SelectItem>
                  {marketplaceIntegrations.map((integration) => (
                    <SelectItem key={integration.id} value={integration.id}>
                      {integration.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              {datePresets.map((preset) => {
                const isSelected =
                  filters.createdFrom === preset.from &&
                  filters.createdTo === preset.to;
                return (
                  <Button
                    key={preset.id}
                    type="button"
                    size="sm"
                    variant={isSelected ? "secondary" : "outline"}
                    onClick={() =>
                      onFilterChange(
                        isSelected
                          ? { createdFrom: null, createdTo: null }
                          : { createdFrom: preset.from, createdTo: preset.to },
                        "push",
                      )
                    }
                  >
                    {t(`toolbar.datePresets.${preset.id}`)}
                  </Button>
                );
              })}

              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="orders-filter-created-from"
                  className="text-xs font-medium text-muted-foreground"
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
                  className="h-9 w-36 text-xs"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="orders-filter-created-to"
                  className="text-xs font-medium text-muted-foreground"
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
                  className="h-9 w-36 text-xs"
                />
              </div>
            </div>
          </>
        }
        trailingMeta={
          timeZone ? (
            <span className="text-xs text-muted-foreground">
              {t("toolbar.timesInZone", { timeZone })}
            </span>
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
              reason: isApiProblemError(integrationsError)
                ? (integrationsError.detail ?? integrationsError.title)
                : (integrationsError?.message ?? ""),
            })}
          </span>
        </div>
      ) : null}
    </div>
  );
}
