import { OfferLinkFilter, OfferSyncStatus } from "@openbase/contracts";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  parsePageSizeParam,
  serializePageSizeParam,
  type TablePageSizeSetting,
} from "@/components/data-table";

export interface MarketplaceOffersUrlFilters {
  readonly integrationId?: string;
  readonly linkStatus?: OfferLinkFilter;
  readonly syncStatus?: OfferSyncStatus;
  readonly publicationStatus?: string;
  readonly search?: string;
}

export interface MarketplaceOffersUrlState {
  readonly filters: MarketplaceOffersUrlFilters;
  readonly pageSize: TablePageSizeSetting;
  readonly offerId: string | null;
}

export interface MarketplaceOffersUrlPatch {
  readonly integrationId?: string | null;
  readonly linkStatus?: OfferLinkFilter | null;
  readonly syncStatus?: OfferSyncStatus | null;
  readonly publicationStatus?: string | null;
  readonly search?: string | null;
  readonly pageSize?: TablePageSizeSetting | null;
  readonly offerId?: string | null;
}

const LINK_FILTER_LOOKUP: Readonly<Record<string, OfferLinkFilter>> = {
  [OfferLinkFilter.ALL]: OfferLinkFilter.ALL,
  [OfferLinkFilter.LINKED]: OfferLinkFilter.LINKED,
  [OfferLinkFilter.UNLINKED]: OfferLinkFilter.UNLINKED,
};

const SYNC_STATUS_LOOKUP: Readonly<Record<string, OfferSyncStatus>> = {
  [OfferSyncStatus.SYNCED]: OfferSyncStatus.SYNCED,
  [OfferSyncStatus.PENDING]: OfferSyncStatus.PENDING,
  [OfferSyncStatus.FAILED]: OfferSyncStatus.FAILED,
  [OfferSyncStatus.DISABLED]: OfferSyncStatus.DISABLED,
};

export const OFFER_PUBLICATION_STATUSES = [
  "ACTIVE",
  "INACTIVE",
  "ACTIVATING",
  "ENDED",
  "ARCHIVED",
] as const;

export interface SearchParamsLike {
  get(name: string): string | null;
  toString(): string;
}

export function parseLinkFilterParam(
  value: string | null,
): OfferLinkFilter | undefined {
  if (!value) return undefined;
  return LINK_FILTER_LOOKUP[value];
}

export function parseSyncStatusParam(
  value: string | null,
): OfferSyncStatus | undefined {
  if (!value) return undefined;
  return SYNC_STATUS_LOOKUP[value];
}

export function parseMarketplaceOffersSearchParams(
  params: SearchParamsLike,
): MarketplaceOffersUrlState {
  const rawIntegrationId = params.get("integrationId")?.trim();
  const integrationId =
    rawIntegrationId && rawIntegrationId.length > 0
      ? rawIntegrationId
      : undefined;

  const parsedLink = parseLinkFilterParam(params.get("linkStatus"));
  const linkStatus =
    parsedLink && parsedLink !== OfferLinkFilter.ALL ? parsedLink : undefined;

  const syncStatus = parseSyncStatusParam(params.get("syncStatus"));

  const rawPubStatus = params.get("publicationStatus")?.trim();
  const publicationStatus =
    rawPubStatus && rawPubStatus.length > 0 ? rawPubStatus : undefined;

  const rawSearch = params.get("search")?.trim();
  const search = rawSearch && rawSearch.length > 0 ? rawSearch : undefined;

  const rawOfferId = params.get("offerId")?.trim();
  const offerId = rawOfferId && rawOfferId.length > 0 ? rawOfferId : null;
  const pageSize = parsePageSizeParam(params.get("limit"));

  return {
    filters: {
      ...(integrationId ? { integrationId } : {}),
      ...(linkStatus ? { linkStatus } : {}),
      ...(syncStatus ? { syncStatus } : {}),
      ...(publicationStatus ? { publicationStatus } : {}),
      ...(search ? { search } : {}),
    },
    pageSize,
    offerId,
  };
}

export function buildMarketplaceOffersUrl(
  pathname: string,
  currentParams: SearchParamsLike,
  patch: MarketplaceOffersUrlPatch,
): string {
  const next = new URLSearchParams(currentParams.toString());

  const applyField = (key: string, value: string | null | undefined) => {
    if (value === undefined) return;
    if (
      value === null ||
      value.trim().length === 0 ||
      (key === "linkStatus" && value === OfferLinkFilter.ALL)
    ) {
      next.delete(key);
    } else {
      next.set(key, value.trim());
    }
  };

  applyField("integrationId", patch.integrationId);
  applyField("linkStatus", patch.linkStatus);
  applyField("syncStatus", patch.syncStatus);
  applyField("publicationStatus", patch.publicationStatus);
  applyField("search", patch.search);
  applyField("offerId", patch.offerId);
  if (patch.pageSize !== undefined) {
    const serialized =
      patch.pageSize === null
        ? serializePageSizeParam(DEFAULT_TABLE_PAGE_SIZE)
        : serializePageSizeParam(patch.pageSize);
    applyField("limit", serialized);
  }

  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function countActiveOfferFilters(
  filters: MarketplaceOffersUrlFilters,
): number {
  let count = 0;
  if (filters.integrationId) count += 1;
  if (filters.linkStatus && filters.linkStatus !== OfferLinkFilter.ALL)
    count += 1;
  if (filters.syncStatus) count += 1;
  if (filters.publicationStatus) count += 1;
  if (filters.search) count += 1;
  return count;
}

export function serializeOfferFiltersKey(
  filters: MarketplaceOffersUrlFilters,
): string {
  return JSON.stringify({
    integrationId: filters.integrationId ?? null,
    linkStatus: filters.linkStatus ?? null,
    syncStatus: filters.syncStatus ?? null,
    publicationStatus: filters.publicationStatus ?? null,
    search: filters.search ?? null,
  });
}
