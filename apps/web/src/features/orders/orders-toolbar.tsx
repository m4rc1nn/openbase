"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  OrderStatus,
  PaymentStatus,
  type Integration,
} from "@openbase/contracts";
import { AlertCircle, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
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
import {
  hasActiveOrderFilters,
  parseOrderStatusParam,
  parsePaymentStatusParam,
  type OrdersUrlFilters,
  type OrdersUrlPatch,
} from "./filters";
import { getOperatorTimeZone } from "@/lib/formatters";

const ALL_VALUE = "__all__";
const SEARCH_DEBOUNCE_MS = 300;

const emptySubscribe = (): (() => void) => () => { };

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

const PAYMENT_STATUS_OPTIONS: readonly PaymentStatus[] = [
  PaymentStatus.UNPAID,
  PaymentStatus.PAID,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

export interface OrdersToolbarProps {
  readonly filters: OrdersUrlFilters;
  readonly integrations: readonly Integration[];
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
  const currentUrlSearch = filters.search ?? "";
  const [draftState, setDraftState] = useState<{
    readonly urlSearch: string;
    readonly value: string;
  }>({ urlSearch: currentUrlSearch, value: currentUrlSearch });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchDraft =
    draftState.urlSearch === currentUrlSearch
      ? draftState.value
      : currentUrlSearch;

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const handleSearchChange = (value: string) => {
    setDraftState({ urlSearch: currentUrlSearch, value });
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      onFilterChange({ search: value.trim() || null }, "replace");
    }, SEARCH_DEBOUNCE_MS);
  };

  const isIntegrationsForbidden =
    isApiProblemError(integrationsError) &&
    (integrationsError.status === 401 || integrationsError.status === 403);

  const showIntegrationsError =
    Boolean(integrationsError) && !isIntegrationsForbidden;

  const activeFilters = hasActiveOrderFilters(filters);
  const timeZone = useOperatorTimeZone();

  const statusLabel = filters.status
    ? t(`status.${filters.status}`)
    : t("toolbar.allStatuses");
  const paymentStatusLabel = filters.paymentStatus
    ? t(`paymentStatus.${filters.paymentStatus}`)
    : t("toolbar.allPayments");
  const selectedIntegration = filters.integrationId
    ? integrations.find((item) => item.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allIntegrations");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            name="search"
            value={searchDraft}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder={t("toolbar.searchPlaceholder")}
            aria-label={t("toolbar.searchAriaLabel")}
            autoComplete="off"
            spellCheck={false}
            className={searchDraft.length > 0 ? "pr-8 pl-8" : "pl-8"}
          />
          {searchDraft.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("toolbar.clearSearchAriaLabel")}
              onClick={() => {
                if (debounceRef.current) {
                  clearTimeout(debounceRef.current);
                }
                setDraftState({ urlSearch: currentUrlSearch, value: "" });
                onFilterChange({ search: null }, "replace");
              }}
              className="absolute top-1/2 right-1.5 -translate-y-1/2"
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          ) : null}
        </div>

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

        {integrations.length > 0 ? (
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
              {integrations.map((integration) => (
                <SelectItem key={integration.id} value={integration.id}>
                  {integration.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}

        {activeFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClearFilters}
          >
            <X aria-hidden="true" className="size-3.5" />
            <span>{t("toolbar.clearFilters")}</span>
          </Button>
        ) : null}

        {timeZone ? (
          <span className="ml-auto text-xs text-muted-foreground">
            {t("toolbar.timesInZone", { timeZone })}
          </span>
        ) : null}
      </div>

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
