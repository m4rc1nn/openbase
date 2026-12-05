"use client";

import { useSyncExternalStore } from "react";
import {
  IntegrationType,
  OrderStatus,
  PaymentStatus,
  type IntegrationSummary,
} from "@openbase/contracts";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableToolbar } from "@/components/data-table";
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
import {
  countActiveOrderFilters,
  parseOrderStatusParam,
  parsePaymentStatusParam,
  type OrdersUrlFilters,
  type OrdersUrlPatch,
} from "./filters";

const ALL_VALUE = "__all__";
const emptySubscribe = (): (() => void) => () => {};

function useOperatorTimeZone(): string | null {
  return useSyncExternalStore(emptySubscribe, getOperatorTimeZone, () => null);
}

const ORDER_STATUS_OPTIONS: readonly OrderStatus[] = [
  OrderStatus.NEW,
  OrderStatus.PAID,
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
  OrderStatus.CANCELLED,
  OrderStatus.RETURNED,
];

const QUICK_STATUS_PILLS: readonly OrderStatus[] = [
  OrderStatus.NEW,
  OrderStatus.PAID,
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
];

const PAYMENT_STATUS_OPTIONS: readonly PaymentStatus[] = [
  PaymentStatus.UNPAID,
  PaymentStatus.PAID,
  PaymentStatus.CASH_ON_DELIVERY,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

export interface OrdersToolbarProps {
  readonly filters: OrdersUrlFilters;
  readonly integrations: readonly IntegrationSummary[];
  readonly integrationsError: Error | null;
  readonly onFilterChange: (
    patch: OrdersUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
}

export function OrdersToolbar({
  filters,
  integrations,
  integrationsError,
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

  const statusLabel = filters.status
    ? t(`status.${filters.status}`)
    : t("toolbar.allStatuses");
  const paymentStatusLabel = filters.paymentStatus
    ? t(`paymentStatus.${filters.paymentStatus}`)
    : t("toolbar.allPayments");
  const marketplaceIntegrations = integrations.filter(
    (item) => item.type === IntegrationType.MARKETPLACE,
  );
  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((item) => item.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allIntegrations");

  return (
    <div className="space-y-2">
      <DataTableToolbar
        searchValue={filters.search ?? ""}
        onSearchChange={(value) =>
          onFilterChange({ search: value || null }, "replace")
        }
        searchPlaceholder={t("toolbar.searchPlaceholder")}
        searchAriaLabel={t("toolbar.searchAriaLabel")}
        activeFilterCount={activeFilterCount}
        onClearFilters={onClearFilters}
        pills={
          <>
            <Button
              type="button"
              size="sm"
              variant={!filters.status ? "default" : "outline"}
              onClick={() => onFilterChange({ status: null }, "push")}
            >
              {t("toolbar.allStatuses")}
            </Button>
            {QUICK_STATUS_PILLS.map((status) => (
              <Button
                key={status}
                type="button"
                size="sm"
                variant={filters.status === status ? "default" : "outline"}
                onClick={() =>
                  onFilterChange(
                    { status: filters.status === status ? null : status },
                    "push",
                  )
                }
              >
                {t(`status.${status}`)}
              </Button>
            ))}
          </>
        }
        filters={
          <>
            <Select
              value={filters.status ?? ALL_VALUE}
              onValueChange={(value) => {
                const parsed =
                  value === null || value === ALL_VALUE
                    ? null
                    : (parseOrderStatusParam(value) ?? null);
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
                <SelectItem value={ALL_VALUE}>
                  {t("toolbar.allStatuses")}
                </SelectItem>
                {ORDER_STATUS_OPTIONS.map((status) => (
                  <SelectItem key={status} value={status}>
                    {t(`status.${status}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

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
                className="w-48"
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
                  className="w-48"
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

            <div className="flex items-center gap-1.5">
              <Input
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
              <span className="text-xs text-muted-foreground">–</span>
              <Input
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
