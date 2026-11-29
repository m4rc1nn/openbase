"use client";

import {
  OfferLinkFilter,
  OfferSyncStatus,
  type Integration,
} from "@openbase/contracts";
import { Loader2, RefreshCw, Wand2 } from "lucide-react";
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
import {
  OFFER_PUBLICATION_STATUSES,
  countActiveOfferFilters,
  parseSyncStatusParam,
  type MarketplaceOffersUrlFilters,
  type MarketplaceOffersUrlPatch,
} from "./filters";

const ALL_VALUE = "__all__";

type KnownPublicationStatus = (typeof OFFER_PUBLICATION_STATUSES)[number];

function isKnownPublicationStatus(
  value: string,
): value is KnownPublicationStatus {
  return OFFER_PUBLICATION_STATUSES.some((status) => status === value);
}
const SYNC_STATUS_OPTIONS: readonly OfferSyncStatus[] = [
  OfferSyncStatus.SYNCED,
  OfferSyncStatus.PENDING,
  OfferSyncStatus.FAILED,
  OfferSyncStatus.DISABLED,
];

export interface MarketplaceOffersSummaryCounts {
  readonly total: number;
  readonly linked: number;
  readonly unlinked: number;
  readonly syncPending: number;
  readonly syncFailed: number;
}

export interface MarketplaceOffersToolbarProps {
  readonly filters: MarketplaceOffersUrlFilters;
  readonly summary: MarketplaceOffersSummaryCounts;
  readonly marketplaceIntegrations: readonly Integration[];
  readonly activeSyncIntegration: Integration | undefined;
  readonly isSyncRunning: boolean;
  readonly isTriggeringSync: boolean;
  readonly onFilterChange: (
    patch: MarketplaceOffersUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
  readonly onTriggerSync: () => void;
  readonly onOpenAutoPairAll: () => void;
}

export function MarketplaceOffersToolbar({
  filters,
  summary,
  marketplaceIntegrations,
  activeSyncIntegration,
  isSyncRunning,
  isTriggeringSync,
  onFilterChange,
  onClearFilters,
  onTriggerSync,
  onOpenAutoPairAll,
}: MarketplaceOffersToolbarProps) {
  const t = useTranslations("marketplaceOffers");

  const activeFilterCount = countActiveOfferFilters(filters);
  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((item) => item.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allIntegrations");
  const syncStatusLabel = filters.syncStatus
    ? t(`syncStatus.${filters.syncStatus}`)
    : t("toolbar.allSyncStatuses");
  const publicationStatusLabel = filters.publicationStatus
    ? isKnownPublicationStatus(filters.publicationStatus)
      ? t(`publicationStatus.${filters.publicationStatus}`)
      : filters.publicationStatus
    : t("toolbar.allPublicationStatuses");

  const isAllActive = !filters.linkStatus && !filters.syncStatus;
  const isLinkedActive =
    filters.linkStatus === OfferLinkFilter.LINKED && !filters.syncStatus;
  const isUnlinkedActive =
    filters.linkStatus === OfferLinkFilter.UNLINKED && !filters.syncStatus;
  const isSyncPendingActive = filters.syncStatus === OfferSyncStatus.PENDING;
  const isSyncFailedActive = filters.syncStatus === OfferSyncStatus.FAILED;

  const syncBusy = isTriggeringSync || isSyncRunning;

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
              onFilterChange({ linkStatus: null, syncStatus: null }, "push")
            }
          >
            <span>{t("filterAll")}</span>
            <Badge
              variant={isAllActive ? "secondary" : "outline"}
              className="ml-1.5 px-1.5 py-0 text-[11px] tabular-nums"
            >
              {summary.total}
            </Badge>
          </Button>

          <Button
            type="button"
            size="sm"
            variant={isLinkedActive ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                { linkStatus: OfferLinkFilter.LINKED, syncStatus: null },
                "push",
              )
            }
          >
            <span>{t("filterLinked")}</span>
            <Badge
              variant={isLinkedActive ? "secondary" : "outline"}
              className="ml-1.5 px-1.5 py-0 text-[11px] tabular-nums"
            >
              {summary.linked}
            </Badge>
          </Button>

          <Button
            type="button"
            size="sm"
            variant={isUnlinkedActive ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                { linkStatus: OfferLinkFilter.UNLINKED, syncStatus: null },
                "push",
              )
            }
          >
            <span>{t("filterUnlinked")}</span>
            <Badge
              variant={isUnlinkedActive ? "secondary" : "outline"}
              className="ml-1.5 px-1.5 py-0 text-[11px] tabular-nums"
            >
              {summary.unlinked}
            </Badge>
          </Button>

          <Button
            type="button"
            size="sm"
            variant={isSyncPendingActive ? "default" : "outline"}
            onClick={() =>
              onFilterChange(
                {
                  linkStatus: OfferLinkFilter.LINKED,
                  syncStatus: OfferSyncStatus.PENDING,
                },
                "push",
              )
            }
          >
            <span>{t("toolbar.syncPendingPill")}</span>
            <Badge
              variant={isSyncPendingActive ? "secondary" : "outline"}
              className="ml-1.5 px-1.5 py-0 text-[11px] tabular-nums"
            >
              {summary.syncPending}
            </Badge>
          </Button>

          <Button
            type="button"
            size="sm"
            variant={isSyncFailedActive ? "destructive" : "outline"}
            onClick={() =>
              onFilterChange(
                {
                  linkStatus: OfferLinkFilter.LINKED,
                  syncStatus: OfferSyncStatus.FAILED,
                },
                "push",
              )
            }
          >
            <span>{t("toolbar.syncFailedPill")}</span>
            <Badge
              variant={
                isSyncFailedActive
                  ? "secondary"
                  : summary.syncFailed > 0
                    ? "destructive"
                    : "outline"
              }
              className="ml-1.5 px-1.5 py-0 text-[11px] tabular-nums"
            >
              {summary.syncFailed}
            </Badge>
          </Button>
        </>
      }
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!activeSyncIntegration || syncBusy}
            title={
              !activeSyncIntegration
                ? t("toolbar.noActiveMarketplaceHint")
                : undefined
            }
            onClick={onTriggerSync}
          >
            {syncBusy ? (
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw aria-hidden="true" className="size-3.5" />
            )}
            <span>{syncBusy ? t("fetching") : t("fetchButton")}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={summary.unlinked === 0}
            onClick={onOpenAutoPairAll}
          >
            <Wand2 aria-hidden="true" className="size-3.5" />
            <span>{t("autoPairButton")}</span>
          </Button>
        </>
      }
      filters={
        <>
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

          <Select
            value={filters.syncStatus ?? ALL_VALUE}
            onValueChange={(value) => {
              const parsed =
                value === null || value === ALL_VALUE
                  ? null
                  : (parseSyncStatusParam(value) ?? null);
              onFilterChange({ syncStatus: parsed }, "push");
            }}
          >
            <SelectTrigger
              aria-label={t("toolbar.syncStatusAriaLabel")}
              className="w-44"
            >
              <SelectValue>{syncStatusLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>
                {t("toolbar.allSyncStatuses")}
              </SelectItem>
              {SYNC_STATUS_OPTIONS.map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`syncStatus.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={filters.publicationStatus ?? ALL_VALUE}
            onValueChange={(value) => {
              const next = value === null || value === ALL_VALUE ? null : value;
              onFilterChange({ publicationStatus: next }, "push");
            }}
          >
            <SelectTrigger
              aria-label={t("toolbar.publicationStatusAriaLabel")}
              className="w-44"
            >
              <SelectValue>{publicationStatusLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>
                {t("toolbar.allPublicationStatuses")}
              </SelectItem>
              {OFFER_PUBLICATION_STATUSES.map((pubStatus) => (
                <SelectItem key={pubStatus} value={pubStatus}>
                  {t(`publicationStatus.${pubStatus}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      }
    />
  );
}
