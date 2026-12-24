"use client";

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
  FilterChip,
  FilterOptionButton,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { Button } from "@/components/ui/button";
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
  const syncStatusLabel =
    filters.syncStatus === OfferSyncStatus.FAILED
      ? t("toolbar.syncFailedPill")
      : filters.syncStatus === OfferSyncStatus.PENDING
        ? t("toolbar.syncPendingPill")
        : filters.syncStatus === OfferSyncStatus.SYNCED
          ? t("syncStatus.SYNCED")
          : filters.syncStatus === OfferSyncStatus.DISABLED
            ? t("syncStatus.DISABLED")
            : null;
  const pairingChipLabel =
    syncStatusLabel ??
    (isLinkedActive
      ? t("filterLinked")
      : isUnlinkedActive
        ? t("filterUnlinked")
        : null);
  const panelFilterCount =
    (!isAllActive ? 1 : 0) +
    (filters.integrationId ? 1 : 0) +
    (filters.publicationStatus ? 1 : 0);

  const activeFilterChips =
    panelFilterCount > 0 ? (
      <>
        {!isAllActive && pairingChipLabel ? (
          <FilterChip
            label={t("toolbar.pairingStatusLabel")}
            value={pairingChipLabel}
            removeAriaLabel={tTable("removeFilter", {
              label: pairingChipLabel,
            })}
            onRemove={() =>
              onFilterChange({ linkStatus: null, syncStatus: null }, "push")
            }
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
              {t("toolbar.pairingStatusLabel")}
            </span>
            <div
              role="group"
              aria-label={t("toolbar.pairingStatusLabel")}
              className="flex flex-wrap gap-1.5"
            >
              <FilterOptionButton
                label={`${t("filterAll")} (${summary.total})`}
                selected={isAllActive}
                onClick={() =>
                  onFilterChange({ linkStatus: null, syncStatus: null }, "push")
                }
              />
              <FilterOptionButton
                label={`${t("filterLinked")} (${summary.linked})`}
                selected={isLinkedActive}
                onClick={() =>
                  onFilterChange(
                    isLinkedActive
                      ? { linkStatus: null, syncStatus: null }
                      : {
                          linkStatus: OfferLinkFilter.LINKED,
                          syncStatus: null,
                        },
                    "push",
                  )
                }
              />
              <FilterOptionButton
                label={`${t("filterUnlinked")} (${summary.unlinked})`}
                selected={isUnlinkedActive}
                onClick={() =>
                  onFilterChange(
                    isUnlinkedActive
                      ? { linkStatus: null, syncStatus: null }
                      : {
                          linkStatus: OfferLinkFilter.UNLINKED,
                          syncStatus: null,
                        },
                    "push",
                  )
                }
              />
              <FilterOptionButton
                label={`${t("toolbar.syncFailedPill")} (${summary.syncFailed})`}
                selected={isSyncFailedActive}
                onClick={() =>
                  onFilterChange(
                    isSyncFailedActive
                      ? { linkStatus: null, syncStatus: null }
                      : {
                          linkStatus: OfferLinkFilter.LINKED,
                          syncStatus: OfferSyncStatus.FAILED,
                        },
                    "push",
                  )
                }
              />
            </div>
          </div>

          <div className="space-y-2 border-t pt-3.5">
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
