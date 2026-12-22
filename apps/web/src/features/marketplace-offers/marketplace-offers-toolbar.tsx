"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  OfferLinkFilter,
  OfferSyncStatus,
  type Integration,
} from "@openbase/contracts";
import { Loader2, RefreshCw, Wand2 } from "lucide-react";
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
import { prefetchMarketplaceOffersList } from "@/lib/prefetch";
import {
  OFFER_PUBLICATION_STATUSES,
  countActiveOfferFilters,
  type MarketplaceOffersUrlFilters,
  type MarketplaceOffersUrlPatch,
} from "./filters";

type KnownPublicationStatus = (typeof OFFER_PUBLICATION_STATUSES)[number];

function isKnownPublicationStatus(
  value: string,
): value is KnownPublicationStatus {
  return OFFER_PUBLICATION_STATUSES.some((status) => status === value);
}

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
  readonly activeSyncIntegration?: Integration | undefined;
  readonly isSyncRunning?: boolean;
  readonly isTriggeringSync?: boolean;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly totalCount?: number;
  readonly loadedCount?: number;
  readonly isLoadingAll?: boolean;
  readonly reachedCap?: boolean;
  readonly onStopLoadingAll?: () => void;
  readonly onFilterChange: (
    patch: MarketplaceOffersUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
  readonly onTriggerSync?: () => void;
  readonly onOpenAutoPairAll?: () => void;
}

export function MarketplaceOffersToolbar({
  filters,
  summary,
  marketplaceIntegrations,
  activeSyncIntegration,
  isSyncRunning,
  isTriggeringSync,
  pageSize,
  onPageSizeChange,
  totalCount,
  loadedCount,
  isLoadingAll,
  reachedCap,
  onStopLoadingAll,
  onFilterChange,
  onClearFilters,
  onTriggerSync,
  onOpenAutoPairAll,
}: MarketplaceOffersToolbarProps) {
  const t = useTranslations("marketplaceOffers");
  const tTable = useTranslations("dataTable");
  const queryClient = useQueryClient();

  const activeFilterCount = countActiveOfferFilters(filters);
  const selectedIntegration = filters.integrationId
    ? marketplaceIntegrations.find((item) => item.id === filters.integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("toolbar.allIntegrations");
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
  const isSyncFailedActive = filters.syncStatus === OfferSyncStatus.FAILED;

  const syncBusy = isTriggeringSync || isSyncRunning;
  const panelFilterCount =
    (filters.integrationId ? 1 : 0) + (filters.publicationStatus ? 1 : 0);

  const activeFilterChips =
    panelFilterCount > 0 ? (
      <>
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

        {filters.publicationStatus ? (
          <FilterChip
            label={t("toolbar.publicationStatusLabel")}
            value={publicationStatusLabel}
            removeAriaLabel={tTable("removeFilter", {
              label: publicationStatusLabel,
            })}
            onRemove={() => onFilterChange({ publicationStatus: null }, "push")}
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
          items={[
            {
              id: "all",
              label: t("filterAll"),
              count: summary.total,
              active: isAllActive,
              onSelect: () =>
                onFilterChange({ linkStatus: null, syncStatus: null }, "push"),
              onPrefetch: () =>
                prefetchMarketplaceOffersList(queryClient, {
                  ...filters,
                  linkStatus: undefined,
                  syncStatus: undefined,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
            {
              id: "linked",
              label: t("filterLinked"),
              count: summary.linked,
              active: isLinkedActive,
              onSelect: () =>
                onFilterChange(
                  { linkStatus: OfferLinkFilter.LINKED, syncStatus: null },
                  "push",
                ),
              onPrefetch: () =>
                prefetchMarketplaceOffersList(queryClient, {
                  ...filters,
                  linkStatus: OfferLinkFilter.LINKED,
                  syncStatus: undefined,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
            {
              id: "unlinked",
              label: t("filterUnlinked"),
              count: summary.unlinked,
              active: isUnlinkedActive,
              onSelect: () =>
                onFilterChange(
                  { linkStatus: OfferLinkFilter.UNLINKED, syncStatus: null },
                  "push",
                ),
              onPrefetch: () =>
                prefetchMarketplaceOffersList(queryClient, {
                  ...filters,
                  linkStatus: OfferLinkFilter.UNLINKED,
                  syncStatus: undefined,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
            {
              id: "sync-failed",
              label: t("toolbar.syncFailedPill"),
              count: summary.syncFailed,
              active: isSyncFailedActive,
              tone: "danger",
              onSelect: () =>
                onFilterChange(
                  {
                    linkStatus: OfferLinkFilter.LINKED,
                    syncStatus: OfferSyncStatus.FAILED,
                  },
                  "push",
                ),
              onPrefetch: () =>
                prefetchMarketplaceOffersList(queryClient, {
                  ...filters,
                  linkStatus: OfferLinkFilter.LINKED,
                  syncStatus: OfferSyncStatus.FAILED,
                  limit: resolveQueryLimit(pageSize ?? DEFAULT_TABLE_PAGE_SIZE),
                }),
            },
          ]}
        />
      }
      actions={
        onTriggerSync || onOpenAutoPairAll ? (
          <>
            {onTriggerSync ? (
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
                  <Loader2
                    aria-hidden="true"
                    className="size-3.5 animate-spin"
                  />
                ) : (
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                )}
                <span>{syncBusy ? t("fetching") : t("fetchButton")}</span>
              </Button>
            ) : null}

            {onOpenAutoPairAll ? (
              <Button
                type="button"
                size="sm"
                disabled={summary.unlinked === 0}
                onClick={onOpenAutoPairAll}
              >
                <Wand2 aria-hidden="true" className="size-3.5" />
                <span>{t("autoPairButton")}</span>
              </Button>
            ) : null}
          </>
        ) : undefined
      }
      filterPanelActiveCount={panelFilterCount}
      activeFilterChips={activeFilterChips}
      filterPanel={
        <div className="space-y-4">
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-foreground">
              {t("toolbar.publicationStatusLabel")}
            </span>
            <div
              role="group"
              aria-label={t("toolbar.publicationStatusAriaLabel")}
              className="flex flex-wrap gap-1.5"
            >
              <FilterOptionButton
                label={t("toolbar.allPublicationStatuses")}
                selected={!filters.publicationStatus}
                onClick={() =>
                  onFilterChange({ publicationStatus: null }, "push")
                }
              />
              {OFFER_PUBLICATION_STATUSES.map((pubStatus) => (
                <FilterOptionButton
                  key={pubStatus}
                  label={t(`publicationStatus.${pubStatus}`)}
                  selected={filters.publicationStatus === pubStatus}
                  onClick={() =>
                    onFilterChange(
                      {
                        publicationStatus:
                          filters.publicationStatus === pubStatus
                            ? null
                            : pubStatus,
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
        pageSize !== undefined && onPageSizeChange ? (
          <DataTablePageSizeSelect
            value={pageSize}
            onChange={onPageSizeChange}
            totalCount={totalCount}
            loadedCount={loadedCount}
            isLoadingAll={isLoadingAll}
            reachedCap={reachedCap}
            onStopLoadingAll={onStopLoadingAll}
          />
        ) : undefined
      }
    />
  );
}
