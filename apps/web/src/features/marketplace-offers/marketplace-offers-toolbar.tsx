"use client";

import {
  OfferLinkFilter,
  OfferSyncStatus,
  type Integration,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import {
  DataTablePageSizeSelect,
  DataTableToolbar,
  FilterChip,
  FilterOptionButton,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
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
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly onFilterChange: (
    patch: MarketplaceOffersUrlPatch,
    mode: "push" | "replace",
  ) => void;
  readonly onClearFilters: () => void;
}

export function MarketplaceOffersToolbar({
  filters,
  summary,
  marketplaceIntegrations,
  pageSize,
  onPageSizeChange,
  onFilterChange,
  onClearFilters,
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
          ariaLabel={t("toolbar.pairingStatusLabel")}
          items={[
            {
              id: "all",
              label: t("filterAll"),
              count: summary.total,
              active: isAllActive,
              onSelect: () =>
                onFilterChange({ linkStatus: null, syncStatus: null }, "push"),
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
            },
            {
              id: "syncFailed",
              label: t("toolbar.syncFailedPill"),
              count: summary.syncFailed,
              tone: summary.syncFailed > 0 ? "danger" : "default",
              active: isSyncFailedActive,
              onSelect: () =>
                onFilterChange(
                  {
                    linkStatus: OfferLinkFilter.LINKED,
                    syncStatus: OfferSyncStatus.FAILED,
                  },
                  "push",
                ),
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
          />
        ) : undefined
      }
    />
  );
}
