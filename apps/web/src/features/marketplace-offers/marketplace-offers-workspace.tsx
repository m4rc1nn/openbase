"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  BulkEditEntityType,
  MarketplaceOfferSyncRunStatus,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Link2,
  Loader2,
  PackagePlus,
  RefreshCw,
  TableProperties,
  Unlink,
  Wand2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useBulkEditHandoff } from "@/components/bulk-edit";
import {
  DataTableBulkBar,
  DataTableEmptyState,
  DataTableSkeleton,
  resolveQueryLimit,
  useEntitySelection,
  useTablePageSize,
} from "@/components/data-table";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ListingStockCapDialog } from "@/components/catalog/listing-stock-cap-dialog";
import { useUpdateListingMutation } from "@/hooks/use-catalog-queries";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { TechnicalDetailsDisclosure } from "@/components/openbase/problem-alert";
import { isApiProblemError } from "@/lib/api/errors";
import {
  isSafeDomainDetail,
  sanitizeDiagnosticText,
} from "@/lib/api/human-errors";
import { useHumanError } from "@/lib/api/use-human-error";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { AutoPairDialog } from "./auto-pair-dialog";
import {
  buildMarketplaceOffersUrl,
  countActiveOfferFilters,
  parseMarketplaceOffersSearchParams,
  serializeOfferFiltersKey,
  type MarketplaceOffersUrlPatch,
} from "./filters";
import { MarketplaceOffersTable } from "./marketplace-offers-table";
import { MarketplaceOffersToolbar } from "./marketplace-offers-toolbar";
import { OfferExpandedRow } from "./offer-expanded-row";
import { PairOfferDialog } from "./pair-offer-dialog";
import {
  useBulkUnpairMarketplaceOffersMutation,
  useInfiniteMarketplaceOffers,
  useMarketplaceOfferSyncRun,
  useMarketplaceOfferSyncRuns,
  useSyncMarketplaceOffersMutation,
  useSyncSelectedListingsMutation,
  useUnpairMarketplaceOfferMutation,
} from "./use-marketplace-offers-queries";

type AutoPairDialogMode =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly selectedOfferIds?: readonly string[];
      readonly defaultCreateMissing: boolean;
    };

type PendingUnpair =
  | { readonly kind: "single"; readonly offer: MarketplaceOfferSummary }
  | {
      readonly kind: "bulk";
      readonly offers: readonly MarketplaceOfferSummary[];
    };

export function MarketplaceOffersWorkspace() {
  const t = useTranslations("marketplaceOffers");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const { presentError } = useHumanError();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/marketplace-offers";
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const { filters, pageSize, offerId } = useMemo(
    () => parseMarketplaceOffersSearchParams(searchParams),
    [searchParams],
  );
  const filtersKey = useMemo(
    () => serializeOfferFiltersKey(filters),
    [filters],
  );
  const activeFilterCount = useMemo(
    () => countActiveOfferFilters(filters),
    [filters],
  );

  const selection = useEntitySelection(filtersKey);
  const [pairingOffer, setPairingOffer] =
    useState<MarketplaceOfferSummary | null>(null);
  const [bulkPairingOffers, setBulkPairingOffers] = useState<
    readonly MarketplaceOfferSummary[]
  >([]);
  const [autoPairMode, setAutoPairMode] = useState<AutoPairDialogMode>({
    open: false,
  });
  const [pendingUnpair, setPendingUnpair] = useState<PendingUnpair | null>(
    null,
  );
  const [trackedSyncRun, setTrackedSyncRun] = useState<{
    readonly integrationId: string;
    readonly runId: string;
  } | null>(null);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);

  const integrationsQuery = useIntegrationsListQuery();
  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (item) => item.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );
  const activeSyncIntegration = useMemo(() => {
    if (filters.integrationId) {
      const selected = marketplaceIntegrations.find(
        (item) => item.id === filters.integrationId && item.status === "ACTIVE",
      );
      if (selected) return selected;
    }
    return marketplaceIntegrations.find((item) => item.status === "ACTIVE");
  }, [filters.integrationId, marketplaceIntegrations]);

  const recentRunsQuery = useMarketplaceOfferSyncRuns(
    activeSyncIntegration?.id ?? null,
  );

  // Resume tracking automatically if the backend has an active or recently failed sync run
  const recentBackendRun = useMemo(() => {
    const runs = recentRunsQuery.data?.data ?? [];
    const active = runs.find(
      (run) =>
        run.status === MarketplaceOfferSyncRunStatus.PENDING ||
        run.status === MarketplaceOfferSyncRunStatus.RUNNING,
    );
    if (active) return active;

    const latest = runs[0];
    if (
      latest &&
      latest.status === MarketplaceOfferSyncRunStatus.FAILED &&
      latest.id !== dismissedRunId
    ) {
      return latest;
    }
    return null;
  }, [dismissedRunId, recentRunsQuery.data]);

  const effectiveTrackedRun =
    trackedSyncRun ??
    (recentBackendRun
      ? {
          integrationId: recentBackendRun.integrationId,
          runId: recentBackendRun.id,
        }
      : null);

  const syncRunStatusQuery = useMarketplaceOfferSyncRun(
    effectiveTrackedRun?.integrationId ?? null,
    effectiveTrackedRun?.runId ?? null,
  );

  const lastCompletedRunRef = useRef<string | null>(null);
  const lastFailedRunRef = useRef<string | null>(null);
  const currentSyncRun = syncRunStatusQuery.data;

  useEffect(() => {
    if (!currentSyncRun) return;

    if (
      currentSyncRun.status === MarketplaceOfferSyncRunStatus.COMPLETED &&
      lastCompletedRunRef.current !== currentSyncRun.id
    ) {
      lastCompletedRunRef.current = currentSyncRun.id;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      if (currentSyncRun.fetchedCount === 0) {
        toast.info(
          t("syncProgress.completedEmptyTitle"),
          t("syncProgress.completedEmptyDescription"),
        );
      } else {
        toast.success(
          t("syncProgress.completedTitle"),
          t("syncProgress.completedDescription", {
            count: currentSyncRun.fetchedCount,
          }),
        );
      }
      return;
    }

    if (
      currentSyncRun.status === MarketplaceOfferSyncRunStatus.FAILED &&
      lastFailedRunRef.current !== currentSyncRun.id
    ) {
      lastFailedRunRef.current = currentSyncRun.id;
      toast.error(
        t("syncProgress.failedTitle"),
        currentSyncRun.error ?? t("syncProgress.failedFallback"),
      );
    }
  }, [currentSyncRun, queryClient, t, toast]);

  const isSyncRunning =
    currentSyncRun?.status === MarketplaceOfferSyncRunStatus.PENDING ||
    currentSyncRun?.status === MarketplaceOfferSyncRunStatus.RUNNING;

  const offersQuery = useInfiniteMarketplaceOffers({
    ...filters,
    limit: resolveQueryLimit(pageSize),
  });
  const totalCount =
    offersQuery.data?.pages[0]?.pageInfo.totalCount ??
    offersQuery.data?.pages[0]?.summary.total;
  const { openBulkEdit, isPreparing: isPreparingBulkEdit } = useBulkEditHandoff(
    {
      entityType: BulkEditEntityType.MARKETPLACE_OFFERS,
      targetPath: "/marketplace-offers/bulk-edit",
    },
  );
  const syncMutation = useSyncMarketplaceOffersMutation();
  const unpairMutation = useUnpairMarketplaceOfferMutation();
  const bulkUnpairMutation = useBulkUnpairMarketplaceOffersMutation();
  const syncListingsMutation = useSyncSelectedListingsMutation();
  const updateListingMutation = useUpdateListingMutation();

  const loadedOffers = useMemo(
    () => offersQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [offersQuery.data],
  );
  const { isLoadingAll, reachedCap, stopLoadingAll } = useTablePageSize({
    setting: pageSize,
    filtersKey,
    hasNextPage: Boolean(offersQuery.hasNextPage),
    isFetchingNextPage: offersQuery.isFetchingNextPage,
    isFetchNextPageError: offersQuery.isFetchNextPageError,
    loadedCount: loadedOffers.length,
    fetchNextPage: offersQuery.fetchNextPage,
  });
  const summary = offersQuery.data?.pages[0]?.summary ?? {
    total: 0,
    linked: 0,
    unlinked: 0,
    syncPending: 0,
    syncFailed: 0,
  };

  const selectedOffers = useMemo(
    () =>
      loadedOffers.filter((offer) => Boolean(selection.rowSelection[offer.id])),
    [loadedOffers, selection.rowSelection],
  );
  const selectedLinkedOffers = useMemo(
    () => selectedOffers.filter((offer) => Boolean(offer.linkedVariant)),
    [selectedOffers],
  );
  const selectedPairableOffers = useMemo(
    () =>
      selectedOffers.filter((offer) => offer.publicationStatus !== "ARCHIVED"),
    [selectedOffers],
  );
  const selectedUnlinkedOffers = useMemo(
    () => selectedPairableOffers.filter((offer) => !offer.linkedVariant),
    [selectedPairableOffers],
  );
  const selectedSyncableListings = useMemo(
    () =>
      selectedLinkedOffers
        .filter(
          (offer) =>
            offer.publicationStatus !== "ARCHIVED" &&
            Boolean(offer.linkedVariant?.syncStockEnabled),
        )
        .map((offer) => ({
          integrationId: offer.integrationId,
          listingId: offer.linkedVariant?.listingId ?? "",
        }))
        .filter((target) => target.listingId.length > 0),
    [selectedLinkedOffers],
  );

  const handleFilterChange = useCallback(
    (patch: MarketplaceOffersUrlPatch, mode: "push" | "replace") => {
      const nextUrl = buildMarketplaceOffersUrl(pathname, searchParams, patch);
      if (mode === "push") {
        router.push(nextUrl, { scroll: false });
      } else {
        router.replace(nextUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const handleClearFilters = useCallback(() => {
    const nextUrl = buildMarketplaceOffersUrl(pathname, searchParams, {
      integrationId: null,
      linkStatus: null,
      syncStatus: null,
      publicationStatus: null,
      search: null,
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const [expandedOfferId, setExpandedOfferId] = useState<string | null>(
    () => offerId ?? null,
  );
  const [stockCapOffer, setStockCapOffer] =
    useState<MarketplaceOfferSummary | null>(null);

  const handleOpenDetail = useCallback((targetOfferId: string) => {
    setExpandedOfferId((prev) =>
      prev === targetOfferId ? null : targetOfferId,
    );
  }, []);

  const handleTriggerSync = useCallback(() => {
    if (!activeSyncIntegration) return;
    syncMutation.mutate(activeSyncIntegration.id, {
      onSuccess: (run) => {
        setDismissedRunId(null);
        queryClient.setQueryData(
          queryKeys.marketplaceOffers.syncRun(run.integrationId, run.id),
          run,
        );
        setTrackedSyncRun({
          integrationId: run.integrationId,
          runId: run.id,
        });
        toast.info(
          t("syncProgress.startedTitle"),
          t("syncProgress.startedDescription", {
            integration: activeSyncIntegration.name,
          }),
        );
      },
      onError: (err) => {
        toast.error(
          t("syncProgress.failedTitle"),
          presentError(err, { operationKind: "dispatch" }).description,
        );
      },
    });
  }, [
    activeSyncIntegration,
    presentError,
    queryClient,
    syncMutation,
    t,
    toast,
  ]);

  const handleToggleSyncStock = useCallback(
    (offer: MarketplaceOfferSummary) => {
      if (!offer.linkedVariant) {
        return;
      }
      const nextEnabled = !offer.linkedVariant.syncStockEnabled;
      updateListingMutation.mutate(
        {
          variantId: offer.linkedVariant.variantId,
          listingId: offer.linkedVariant.listingId,
          payload: { syncStockEnabled: nextEnabled },
        },
        {
          onSuccess: () => {
            if (nextEnabled) {
              toast.success(
                t("toasts.syncEnabledTitle"),
                t("toasts.syncEnabledDescription"),
              );
            } else {
              toast.success(t("toasts.syncDisabledTitle"));
            }
          },
          onError: (err) => {
            toast.error(
              t("toasts.syncToggleFailedTitle"),
              presentError(err, { operationKind: "write" }).description,
            );
          },
        },
      );
    },
    [presentError, t, toast, updateListingMutation],
  );

  const handleSyncSingleListing = useCallback(
    (offer: MarketplaceOfferSummary) => {
      if (!offer.linkedVariant || !offer.linkedVariant.syncStockEnabled) {
        return;
      }
      syncListingsMutation.mutate(
        [
          {
            integrationId: offer.integrationId,
            listingId: offer.linkedVariant.listingId,
          },
        ],
        {
          onSuccess: (res) => {
            toast.success(
              t("toasts.stockSyncEnqueuedTitle"),
              t("toasts.stockSyncEnqueuedDescription", {
                count: res.enqueuedListings,
              }),
            );
          },
          onError: (err) => {
            toast.error(
              t("toasts.stockSyncFailedTitle"),
              presentError(err, { operationKind: "dispatch" }).description,
            );
          },
        },
      );
    },
    [presentError, syncListingsMutation, t, toast],
  );

  const handleSyncSelectedListings = useCallback(() => {
    if (selectedSyncableListings.length === 0) return;
    syncListingsMutation.mutate(selectedSyncableListings, {
      onSuccess: (res) => {
        toast.success(
          t("toasts.stockSyncEnqueuedTitle"),
          t("toasts.stockSyncEnqueuedDescription", {
            count: res.enqueuedListings,
          }),
        );
        selection.clearSelection();
      },
      onError: (err) => {
        toast.error(
          t("toasts.stockSyncFailedTitle"),
          presentError(err, { operationKind: "dispatch" }).description,
        );
      },
    });
  }, [
    presentError,
    selectedSyncableListings,
    selection,
    syncListingsMutation,
    t,
    toast,
  ]);

  const handleConfirmUnpair = useCallback(() => {
    if (!pendingUnpair) return;

    if (pendingUnpair.kind === "single") {
      unpairMutation.mutate(pendingUnpair.offer.id, {
        onSuccess: () => {
          setPendingUnpair(null);
          toast.success(t("toasts.unpairedTitle"));
        },
      });
      return;
    }

    const offerIds = pendingUnpair.offers.map((item) => item.id);
    bulkUnpairMutation.mutate(
      { offerIds },
      {
        onSuccess: (res) => {
          setPendingUnpair(null);
          selection.clearSelection();
          toast.success(
            t("toasts.bulkUnpairedTitle"),
            t("toasts.bulkUnpairedDescription", {
              unpaired: res.unpairedCount,
              skipped: res.skippedCount,
            }),
          );
        },
      },
    );
  }, [bulkUnpairMutation, pendingUnpair, selection, t, toast, unpairMutation]);

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedOffers.length === 0) return;
    const csv = serializeCsv(selectedOffers, [
      { header: "External Offer ID", accessor: (o) => o.externalOfferId },
      { header: "Integration", accessor: (o) => o.integrationName },
      { header: "Title", accessor: (o) => o.name },
      { header: "External SKU", accessor: (o) => o.externalSku },
      { header: "EAN", accessor: (o) => o.ean },
      { header: "Publication Status", accessor: (o) => o.publicationStatus },
      { header: "Channel Stock", accessor: (o) => o.availableStock },
      { header: "Price Gross", accessor: (o) => o.priceGross },
      { header: "Currency", accessor: (o) => o.currency },
      {
        header: "Linked Product",
        accessor: (o) => o.linkedVariant?.productName ?? "",
      },
      { header: "Linked SKU", accessor: (o) => o.linkedVariant?.sku ?? "" },
      {
        header: "Sync Status",
        accessor: (o) => o.linkedVariant?.syncStatus ?? "UNLINKED",
      },
    ]);
    downloadCsv("openbase-marketplace-offers.csv", csv);
    toast.success(
      t("toasts.exportedTitle"),
      t("toasts.exportedDescription", { count: selectedOffers.length }),
    );
  }, [selectedOffers, t, toast]);

  const activeError = offersQuery.error;
  const isForbiddenError =
    isApiProblemError(activeError) &&
    (activeError.status === 401 || activeError.status === 403);

  const unpairPending =
    pendingUnpair?.kind === "bulk"
      ? bulkUnpairMutation.isPending
      : unpairMutation.isPending;
  const unpairError =
    pendingUnpair?.kind === "bulk"
      ? bulkUnpairMutation.error
      : unpairMutation.error;

  const syncBusy = syncMutation.isPending || isSyncRunning;

  return (
    <div className={cn("space-y-6", selection.selectedCount > 0 && "pb-20")}>
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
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
              onClick={handleTriggerSync}
              className="bg-card"
            >
              {syncBusy ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw aria-hidden="true" className="size-3.5" />
              )}
              <span>{syncBusy ? t("fetching") : t("fetchButton")}</span>
            </Button>
          </>
        }
      />

      {currentSyncRun &&
      (currentSyncRun.status === MarketplaceOfferSyncRunStatus.PENDING ||
        currentSyncRun.status === MarketplaceOfferSyncRunStatus.RUNNING ||
        currentSyncRun.status === MarketplaceOfferSyncRunStatus.FAILED ||
        trackedSyncRun?.runId === currentSyncRun.id) ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-sm",
            currentSyncRun.status === MarketplaceOfferSyncRunStatus.FAILED
              ? "border-destructive/40 bg-destructive/5 text-destructive"
              : currentSyncRun.status ===
                  MarketplaceOfferSyncRunStatus.COMPLETED
                ? "border-emerald-500/35 bg-emerald-500/5 text-foreground"
                : "border-blue-500/35 bg-blue-500/5 text-foreground",
          )}
        >
          <div className="flex items-center gap-2.5">
            {currentSyncRun.status === MarketplaceOfferSyncRunStatus.FAILED ? (
              <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            ) : currentSyncRun.status ===
              MarketplaceOfferSyncRunStatus.COMPLETED ? (
              <CheckCircle2
                aria-hidden="true"
                className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
              />
            ) : (
              <Loader2
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400"
              />
            )}
            <div className="space-y-0.5">
              <p className="font-medium">
                {t(`syncProgress.status.${currentSyncRun.status}`)}
              </p>
              <div className="text-xs text-muted-foreground tabular-nums">
                {currentSyncRun.error ? (
                  isSafeDomainDetail(currentSyncRun.error) ? (
                    <p className="break-words text-destructive">
                      {currentSyncRun.error}
                    </p>
                  ) : (
                    <div className="space-y-1 text-destructive">
                      <p>{t("syncProgress.failedTitle")}</p>
                      <TechnicalDetailsDisclosure
                        details={{
                          rawDetail: sanitizeDiagnosticText(
                            currentSyncRun.error,
                          ),
                        }}
                      />
                    </div>
                  )
                ) : (
                  <p>
                    {t("syncProgress.counters", {
                      fetched: currentSyncRun.fetchedCount,
                      processed: currentSyncRun.processedCount,
                      failed: currentSyncRun.failedCount,
                    })}
                  </p>
                )}
              </div>
            </div>
          </div>

          {currentSyncRun.status === MarketplaceOfferSyncRunStatus.COMPLETED ||
          currentSyncRun.status === MarketplaceOfferSyncRunStatus.FAILED ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDismissedRunId(currentSyncRun.id);
                setTrackedSyncRun(null);
              }}
            >
              {tCommon("close")}
            </Button>
          ) : null}
        </div>
      ) : syncRunStatusQuery.error ? (
        <ProblemAlert
          error={syncRunStatusQuery.error}
          showIcon
          className="rounded-xl p-3 text-sm"
          title={t("syncProgress.pollErrorTitle")}
        />
      ) : null}

      <MarketplaceOffersToolbar
        filters={filters}
        summary={summary}
        marketplaceIntegrations={marketplaceIntegrations}
        pageSize={pageSize}
        onPageSizeChange={(next) =>
          handleFilterChange({ pageSize: next }, "push")
        }
        totalCount={totalCount}
        loadedCount={loadedOffers.length}
        isLoadingAll={isLoadingAll}
        reachedCap={reachedCap}
        onStopLoadingAll={stopLoadingAll}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
      />

      {offersQuery.isPending ? (
        <DataTableSkeleton loadingLabel={t("pageTitle")} />
      ) : activeError ? (
        <ProblemAlert
          error={activeError}
          operationKind="read"
          showIcon
          className="rounded-xl p-4 text-sm"
          title={
            isForbiddenError ? t("errors.permissionDeniedTitle") : undefined
          }
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void offersQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : loadedOffers.length === 0 ? (
        <DataTableEmptyState
          icon={<Link2 aria-hidden="true" className="size-5" />}
          hasActiveFilters={activeFilterCount > 0}
          initialTitle={t("emptyTitle")}
          initialDescription={t("emptyDescription")}
          initialAction={
            activeSyncIntegration ? (
              <Button
                type="button"
                size="sm"
                disabled={syncMutation.isPending || isSyncRunning}
                onClick={handleTriggerSync}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>{t("fetchButton")}</span>
              </Button>
            ) : null
          }
          onClearFilters={handleClearFilters}
        />
      ) : (
        <div
          className={cn(
            offersQuery.isPlaceholderData && "opacity-60 transition-opacity",
          )}
        >
          <MarketplaceOffersTable
            offers={loadedOffers}
            totalCount={totalCount ?? summary.total}
            rowSelection={selection.rowSelection}
            onRowSelectionChange={selection.onRowSelectionChange}
            hasNextPage={Boolean(offersQuery.hasNextPage)}
            isFetchingNextPage={offersQuery.isFetchingNextPage}
            onLoadMore={() => void offersQuery.fetchNextPage()}
            onOpenDetail={handleOpenDetail}
            onPairOffer={setPairingOffer}
            onRequestUnpair={(offer) => {
              unpairMutation.reset();
              setPendingUnpair({ kind: "single", offer });
            }}
            onSyncListingStock={handleSyncSingleListing}
            onSetStockCap={setStockCapOffer}
            onToggleSyncStock={handleToggleSyncStock}
            isSyncingStock={syncListingsMutation.isPending}
            isTogglingSyncStock={updateListingMutation.isPending}
            expandedOfferId={expandedOfferId}
            renderExpandedRow={(offer) => (
              <OfferExpandedRow
                offer={offer}
                onPair={setPairingOffer}
                onSyncStock={handleSyncSingleListing}
                onSetStockCap={setStockCapOffer}
                onToggleSyncStock={handleToggleSyncStock}
                isSyncingStock={syncListingsMutation.isPending}
                isTogglingSyncStock={updateListingMutation.isPending}
                onUnpair={(target) => {
                  unpairMutation.reset();
                  setPendingUnpair({ kind: "single", offer: target });
                }}
              />
            )}
          />
        </div>
      )}

      <DataTableBulkBar
        selectedCount={selectedOffers.length}
        loadedCount={loadedOffers.length}
        isPending={
          syncListingsMutation.isPending || bulkUnpairMutation.isPending
        }
        onClearSelection={selection.clearSelection}
        primaryActions={
          <>
            <Button
              type="button"
              size="sm"
              disabled={
                selectedUnlinkedOffers.length === 0 ||
                selectedPairableOffers.length === 0
              }
              title={
                selectedUnlinkedOffers.length === 0
                  ? t("bulk.noUnlinkedSelected")
                  : undefined
              }
              onClick={() => setBulkPairingOffers(selectedPairableOffers)}
            >
              <Link2 aria-hidden="true" className="size-3.5" />
              <span>
                {t("bulk.pairSelected", {
                  count: selectedPairableOffers.length,
                })}
              </span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={selectedUnlinkedOffers.length === 0}
              title={
                selectedUnlinkedOffers.length === 0
                  ? t("bulk.noUnlinkedSelected")
                  : undefined
              }
              onClick={() =>
                setAutoPairMode({
                  open: true,
                  selectedOfferIds: selectedUnlinkedOffers.map((o) => o.id),
                  defaultCreateMissing: false,
                })
              }
            >
              <Wand2 aria-hidden="true" className="size-3.5" />
              <span>{t("bulk.autoPairSelected")}</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                selectedLinkedOffers.length === 0 || isPreparingBulkEdit
              }
              onClick={() =>
                void openBulkEdit(selectedLinkedOffers.map((o) => o.id))
              }
            >
              {isPreparingBulkEdit ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <TableProperties aria-hidden="true" className="size-3.5" />
              )}
              <span>{t("bulk.editSelected")}</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                selectedSyncableListings.length === 0 ||
                syncListingsMutation.isPending
              }
              title={
                selectedSyncableListings.length === 0
                  ? t("bulk.noSyncableSelected")
                  : undefined
              }
              onClick={handleSyncSelectedListings}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{t("bulk.syncStockSelected")}</span>
            </Button>
          </>
        }
        operationGroups={[
          {
            id: "pairing",
            label: t("bulk.groupPairing"),
            items: [
              {
                id: "create-products",
                label: t("bulk.createProductsSelected"),
                icon: <PackagePlus aria-hidden="true" className="size-4" />,
                disabled: selectedUnlinkedOffers.length === 0,
                disabledReason: t("bulk.noUnlinkedSelected"),
                onSelect: () =>
                  setAutoPairMode({
                    open: true,
                    selectedOfferIds: selectedUnlinkedOffers.map((o) => o.id),
                    defaultCreateMissing: true,
                  }),
              },
              {
                id: "export-csv",
                label: tTable("exportSelectedCsv"),
                icon: <Download aria-hidden="true" className="size-4" />,
                onSelect: handleExportSelectedCsv,
              },
            ],
          },
          {
            id: "danger",
            items: [
              {
                id: "unlink-selected",
                label: t("bulk.unlinkSelected", {
                  count: selectedLinkedOffers.length,
                }),
                icon: <Unlink aria-hidden="true" className="size-4" />,
                variant: "destructive",
                disabled: selectedLinkedOffers.length === 0,
                disabledReason: t("bulk.noLinkedSelected"),
                onSelect: () => {
                  bulkUnpairMutation.reset();
                  setPendingUnpair({
                    kind: "bulk",
                    offers: selectedLinkedOffers,
                  });
                },
              },
            ],
          },
        ]}
      />

      <PairOfferDialog
        offer={pairingOffer}
        offers={bulkPairingOffers}
        onClose={() => {
          setPairingOffer(null);
          setBulkPairingOffers([]);
        }}
        onCompleted={() => {
          if (bulkPairingOffers.length > 0) {
            selection.clearSelection();
          }
        }}
      />

      {stockCapOffer?.linkedVariant ? (
        <ListingStockCapDialog
          open
          onOpenChange={(open) => {
            if (!open) setStockCapOffer(null);
          }}
          productId={stockCapOffer.linkedVariant.productId}
          variantId={stockCapOffer.linkedVariant.variantId}
          listingId={stockCapOffer.linkedVariant.listingId}
          offerTitle={stockCapOffer.name}
          externalOfferId={stockCapOffer.externalOfferId}
          currentMaxPublishedStock={
            stockCapOffer.linkedVariant.maxPublishedStock
          }
          syncStockEnabled={stockCapOffer.linkedVariant.syncStockEnabled}
        />
      ) : null}

      {autoPairMode.open ? (
        <AutoPairDialog
          open={autoPairMode.open}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setAutoPairMode({ open: false });
          }}
          integrationId={filters.integrationId ?? activeSyncIntegration?.id}
          selectedOfferIds={autoPairMode.selectedOfferIds}
          defaultCreateMissing={autoPairMode.defaultCreateMissing}
          onCompleted={(res) => {
            if (autoPairMode.selectedOfferIds) {
              selection.clearSelection();
            }
            const linkedTotal =
              res.pairedBySku + res.pairedByEan + res.createdProducts;
            toast.success(
              t("toasts.autoPairCompletedTitle"),
              t("toasts.autoPairCompletedDescription", {
                linked: linkedTotal,
                conflicts: res.conflictCount,
              }),
            );
          }}
        />
      ) : null}

      <ConfirmActionDialog
        open={Boolean(pendingUnpair)}
        title={
          pendingUnpair?.kind === "bulk"
            ? t("unpairConfirm.bulkTitle", {
                count: pendingUnpair.offers.length,
              })
            : t("unpairConfirm.singleTitle")
        }
        description={
          pendingUnpair?.kind === "bulk"
            ? t("unpairConfirm.bulkDescription", {
                count: pendingUnpair.offers.length,
              })
            : t("unpairConfirm.singleDescription", {
                offerId: pendingUnpair?.offer.externalOfferId ?? "",
              })
        }
        confirmLabel={t("unpairConfirm.confirm")}
        pendingLabel={t("unpairConfirm.pending")}
        errorTitle={t("unpairConfirm.errorTitle")}
        isPending={unpairPending}
        error={unpairError}
        onOpenChange={(open) => {
          if (!open) setPendingUnpair(null);
        }}
        onConfirm={handleConfirmUnpair}
      />
    </div>
  );
}
