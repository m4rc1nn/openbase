"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BulkEditEntityType,
  ProductStatus,
  ProductVariantKind,
  type ProductSummary,
} from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  Download,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  TableProperties,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useBulkEditHandoff } from "@/components/bulk-edit";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  DataTableBulkBar,
  DataTableEmptyState,
  DataTablePageSizeSelect,
  DataTableSkeleton,
  DataTableToolbar,
  FilterChip,
  FilterOptionButton,
  parsePageSizeParam,
  resolveQueryLimit,
  serializePageSizeParam,
  useEntitySelection,
  useTablePageSize,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import {
  useBulkUpdateProductStatusMutation,
  useDeleteProductMutation,
} from "@/features/products/use-products-queries";
import { useInfiniteProducts } from "@/hooks/use-catalog-queries";
import { isApiProblemError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import { CreateSetDialog } from "./create-set-dialog";
import { SetsTable } from "./sets-table";

interface SetsUrlPatch {
  readonly status?: ProductStatus | null;
  readonly integrationId?: string | null;
  readonly search?: string | null;
  readonly pageSize?: TablePageSizeSetting | null;
}

function parseStatusParam(raw: string | null): ProductStatus | undefined {
  if (raw === ProductStatus.ACTIVE) return ProductStatus.ACTIVE;
  if (raw === ProductStatus.ARCHIVED) return ProductStatus.ARCHIVED;
  return undefined;
}

function buildSetsUrl(
  pathname: string,
  currentParams: URLSearchParams,
  patch: SetsUrlPatch,
): string {
  const next = new URLSearchParams(currentParams.toString());
  const apply = (key: string, value: string | null | undefined) => {
    if (value === undefined) return;
    if (value === null || value.trim().length === 0) {
      next.delete(key);
    } else {
      next.set(key, value.trim());
    }
  };
  apply("status", patch.status);
  apply("integrationId", patch.integrationId);
  apply("search", patch.search);
  if (patch.pageSize !== undefined) {
    const serialized =
      patch.pageSize === null
        ? serializePageSizeParam(DEFAULT_TABLE_PAGE_SIZE)
        : serializePageSizeParam(patch.pageSize);
    apply("limit", serialized);
  }
  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function SetsCatalog() {
  const t = useTranslations("bundles");
  const tCommon = useTranslations("common");
  const tTable = useTranslations("dataTable");
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/sets";
  const searchParams = useSearchParams();

  const status = parseStatusParam(searchParams.get("status"));
  const rawIntegrationId = searchParams.get("integrationId")?.trim();
  const integrationId =
    rawIntegrationId && rawIntegrationId.length > 0
      ? rawIntegrationId
      : undefined;
  const rawSearch = searchParams.get("search")?.trim();
  const search = rawSearch && rawSearch.length > 0 ? rawSearch : undefined;
  const pageSize = parsePageSizeParam(searchParams.get("limit"));

  const filtersKey = useMemo(
    () =>
      JSON.stringify({
        status: status ?? null,
        integrationId: integrationId ?? null,
        search: search ?? null,
      }),
    [integrationId, search, status],
  );
  const selection = useEntitySelection(filtersKey);

  const activeFilterCount =
    (status ? 1 : 0) + (integrationId ? 1 : 0) + (search ? 1 : 0);

  const [createOpen, setCreateOpen] = useState(false);
  const [pendingArchive, setPendingArchive] = useState<ProductSummary | null>(
    null,
  );
  const [pendingDelete, setPendingDelete] = useState<ProductSummary | null>(
    null,
  );
  const [pendingBulkStatus, setPendingBulkStatus] = useState<{
    readonly status: ProductStatus;
    readonly sets: readonly ProductSummary[];
  } | null>(null);

  const setsQuery = useInfiniteProducts({
    kind: ProductVariantKind.BUNDLE,
    status,
    integrationId,
    search,
    limit: resolveQueryLimit(pageSize),
  });
  const totalCount = setsQuery.data?.pages[0]?.pageInfo.totalCount;
  const { openBulkEdit, isPreparing: isPreparingBulkEdit } = useBulkEditHandoff(
    {
      entityType: BulkEditEntityType.SETS,
      targetPath: "/sets/bulk-edit",
    },
  );
  const integrationsQuery = useIntegrationsListQuery();
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();
  const deleteMutation = useDeleteProductMutation();

  const loadedSets = useMemo(
    () => setsQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [setsQuery.data],
  );
  const { isLoadingAll, reachedCap, stopLoadingAll } = useTablePageSize({
    setting: pageSize,
    filtersKey,
    hasNextPage: Boolean(setsQuery.hasNextPage),
    isFetchingNextPage: setsQuery.isFetchingNextPage,
    isFetchNextPageError: setsQuery.isFetchNextPageError,
    loadedCount: loadedSets.length,
    fetchNextPage: setsQuery.fetchNextPage,
  });

  const selectedSets = useMemo(
    () =>
      loadedSets.filter((s) =>
        s.variants.some(
          (v) =>
            v.kind === ProductVariantKind.BUNDLE &&
            Boolean(selection.rowSelection[v.id]),
        ),
      ),
    [loadedSets, selection.rowSelection],
  );
  const selectedActiveCount = useMemo(
    () => selectedSets.filter((s) => s.status === ProductStatus.ACTIVE).length,
    [selectedSets],
  );
  const selectedArchivedCount = useMemo(
    () =>
      selectedSets.filter((s) => s.status === ProductStatus.ARCHIVED).length,
    [selectedSets],
  );
  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (i) => i.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );
  const selectedIntegration = integrationId
    ? marketplaceIntegrations.find((i) => i.id === integrationId)
    : undefined;
  const integrationLabel = selectedIntegration
    ? selectedIntegration.name
    : t("allChannels");

  const handleFilterChange = useCallback(
    (patch: SetsUrlPatch, mode: "push" | "replace") => {
      const nextUrl = buildSetsUrl(
        pathname,
        new URLSearchParams(searchParams.toString()),
        patch,
      );
      if (mode === "push") {
        router.push(nextUrl, { scroll: false });
      } else {
        router.replace(nextUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const handleClearFilters = useCallback(() => {
    handleFilterChange(
      { status: null, integrationId: null, search: null },
      "push",
    );
  }, [handleFilterChange]);

  const handleConfirmArchive = () => {
    if (!pendingArchive) return;
    const isArchiving = pendingArchive.status !== ProductStatus.ARCHIVED;
    const nextStatus = isArchiving
      ? ProductStatus.ARCHIVED
      : ProductStatus.ACTIVE;

    bulkStatusMutation.mutate(
      { productIds: [pendingArchive.id], status: nextStatus },
      {
        onSuccess: () => {
          setPendingArchive(null);
          toast.success(isArchiving ? t("archivedToast") : t("restoredToast"));
        },
      },
    );
  };

  const handleConfirmDelete = () => {
    if (!pendingDelete) return;
    deleteMutation.mutate(pendingDelete.id, {
      onSuccess: () => {
        setPendingDelete(null);
        toast.success(t("deletedToast"));
      },
    });
  };

  const handleConfirmBulkStatus = () => {
    if (!pendingBulkStatus) return;
    bulkStatusMutation.mutate(
      {
        productIds: pendingBulkStatus.sets.map((s) => s.id),
        status: pendingBulkStatus.status,
      },
      {
        onSuccess: (res) => {
          const isArchiving =
            pendingBulkStatus.status === ProductStatus.ARCHIVED;
          setPendingBulkStatus(null);
          selection.clearSelection();
          toast.success(
            isArchiving
              ? t("bulk.archivedToastTitle")
              : t("bulk.restoredToastTitle"),
            t("bulk.statusToastDescription", { count: res.updatedCount }),
          );
        },
      },
    );
  };

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedSets.length === 0) return;
    const csv = serializeCsv(selectedSets, [
      { header: "Set ID", accessor: (s) => s.id },
      { header: "Name", accessor: (s) => s.name },
      { header: "Status", accessor: (s) => s.status },
      {
        header: "SKU",
        accessor: (s) => s.variants[0]?.sku ?? "",
      },
      {
        header: "Available",
        accessor: (s) => s.variants[0]?.totalSellable ?? 0,
      },
    ]);
    downloadCsv("openbase-sets.csv", csv);
  }, [selectedSets]);

  const activeError = setsQuery.error;
  const isArchivingPending = pendingArchive?.status !== ProductStatus.ARCHIVED;

  return (
    <div className={cn("space-y-6", selection.selectedCount > 0 && "pb-20")}>
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
        actions={
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" className="size-3.5" />
            <span>{t("newSetButton")}</span>
          </Button>
        }
      />

      <DataTableToolbar
        searchValue={search ?? ""}
        onSearchChange={(value) =>
          handleFilterChange({ search: value || null }, "replace")
        }
        searchPlaceholder={t("searchPlaceholder")}
        searchAriaLabel={t("searchPlaceholder")}
        activeFilterCount={activeFilterCount}
        onClearFilters={handleClearFilters}
        filterPanelActiveCount={(status ? 1 : 0) + (integrationId ? 1 : 0)}
        trailingMeta={
          <DataTablePageSizeSelect
            value={pageSize}
            onChange={(next) => handleFilterChange({ pageSize: next }, "push")}
            totalCount={totalCount}
            loadedCount={loadedSets.length}
            isLoadingAll={isLoadingAll}
            reachedCap={reachedCap}
            onStopLoadingAll={stopLoadingAll}
          />
        }
        activeFilterChips={
          status || integrationId ? (
            <>
              {status ? (
                <FilterChip
                  label={t("columns.status")}
                  value={
                    status === ProductStatus.ACTIVE
                      ? t("filterActive")
                      : t("filterArchived")
                  }
                  removeAriaLabel={tTable("removeFilter", {
                    label:
                      status === ProductStatus.ACTIVE
                        ? t("filterActive")
                        : t("filterArchived"),
                  })}
                  onRemove={() => handleFilterChange({ status: null }, "push")}
                />
              ) : null}
              {integrationId ? (
                <FilterChip
                  label={t("allChannels")}
                  value={integrationLabel}
                  removeAriaLabel={tTable("removeFilter", {
                    label: integrationLabel,
                  })}
                  onRemove={() =>
                    handleFilterChange({ integrationId: null }, "push")
                  }
                />
              ) : null}
            </>
          ) : undefined
        }
        filterPanel={
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-foreground">
                {t("columns.status")}
              </span>
              <div
                role="group"
                aria-label={t("columns.status")}
                className="flex flex-wrap gap-1.5"
              >
                <FilterOptionButton
                  label={t("filterAll")}
                  selected={!status}
                  onClick={() => handleFilterChange({ status: null }, "push")}
                />
                <FilterOptionButton
                  label={t("filterActive")}
                  selected={status === ProductStatus.ACTIVE}
                  onClick={() =>
                    handleFilterChange(
                      {
                        status:
                          status === ProductStatus.ACTIVE
                            ? null
                            : ProductStatus.ACTIVE,
                      },
                      "push",
                    )
                  }
                />
                <FilterOptionButton
                  label={t("filterArchived")}
                  selected={status === ProductStatus.ARCHIVED}
                  onClick={() =>
                    handleFilterChange(
                      {
                        status:
                          status === ProductStatus.ARCHIVED
                            ? null
                            : ProductStatus.ARCHIVED,
                      },
                      "push",
                    )
                  }
                />
              </div>
            </div>

            {marketplaceIntegrations.length > 0 ? (
              <div className="space-y-2 border-t pt-3.5">
                <span className="block text-xs font-semibold text-foreground">
                  {t("allChannels")}
                </span>
                <div
                  role="group"
                  aria-label={t("allChannels")}
                  className="flex flex-wrap gap-1.5"
                >
                  <FilterOptionButton
                    label={t("allChannels")}
                    selected={!integrationId}
                    onClick={() =>
                      handleFilterChange({ integrationId: null }, "push")
                    }
                  />
                  {marketplaceIntegrations.map((int) => (
                    <FilterOptionButton
                      key={int.id}
                      label={int.name}
                      selected={integrationId === int.id}
                      onClick={() =>
                        handleFilterChange(
                          {
                            integrationId:
                              integrationId === int.id ? null : int.id,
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
      />

      {setsQuery.isPending ? (
        <DataTableSkeleton loadingLabel={t("pageTitle")} />
      ) : activeError ? (
        <ProblemAlert
          error={activeError}
          showIcon
          className="rounded-xl p-4 text-sm"
          title={
            isApiProblemError(activeError)
              ? activeError.title
              : t("loadErrorTitle")
          }
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void setsQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : loadedSets.length === 0 ? (
        <DataTableEmptyState
          icon={<Layers aria-hidden="true" className="size-5" />}
          hasActiveFilters={activeFilterCount > 0}
          initialTitle={t("emptyTitle")}
          initialDescription={t("emptyDescription")}
          initialAction={
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{t("newSetButton")}</span>
            </Button>
          }
          onClearFilters={handleClearFilters}
        />
      ) : (
        <div
          className={cn(
            setsQuery.isPlaceholderData && "opacity-60 transition-opacity",
          )}
        >
          <SetsTable
            sets={loadedSets}
            totalCount={totalCount}
            rowSelection={selection.rowSelection}
            onRowSelectionChange={selection.onRowSelectionChange}
            hasNextPage={Boolean(setsQuery.hasNextPage)}
            isFetchingNextPage={setsQuery.isFetchingNextPage}
            onLoadMore={() => void setsQuery.fetchNextPage()}
            onToggleArchive={(setProduct) => {
              bulkStatusMutation.reset();
              setPendingArchive(setProduct);
            }}
            onDelete={(setProduct) => {
              deleteMutation.reset();
              setPendingDelete(setProduct);
            }}
          />
        </div>
      )}

      <DataTableBulkBar
        selectedCount={selectedSets.length}
        loadedCount={loadedSets.length}
        isPending={bulkStatusMutation.isPending}
        onClearSelection={selection.clearSelection}
        primaryActions={
          <>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={isPreparingBulkEdit}
              onClick={() => void openBulkEdit(selectedSets.map((s) => s.id))}
            >
              {isPreparingBulkEdit ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <TableProperties aria-hidden="true" className="size-3.5" />
              )}
              <span>{t("bulk.editSelected")}</span>
            </Button>
          </>
        }
        operationGroups={[
          {
            id: "export",
            items: [
              {
                id: "export-csv",
                label: tTable("exportSelectedCsv"),
                icon: <Download aria-hidden="true" className="size-4" />,
                onSelect: handleExportSelectedCsv,
              },
            ],
          },
          {
            id: "lifecycle",
            items: [
              {
                id: "archive",
                label: t("archiveSet"),
                icon: <Archive aria-hidden="true" className="size-4" />,
                disabled: selectedActiveCount === 0,
                onSelect: () => {
                  bulkStatusMutation.reset();
                  setPendingBulkStatus({
                    status: ProductStatus.ARCHIVED,
                    sets: selectedSets,
                  });
                },
              },
              {
                id: "restore",
                label: t("restoreSet"),
                icon: <ArchiveRestore aria-hidden="true" className="size-4" />,
                hidden: selectedArchivedCount === 0,
                onSelect: () => {
                  bulkStatusMutation.reset();
                  setPendingBulkStatus({
                    status: ProductStatus.ACTIVE,
                    sets: selectedSets,
                  });
                },
              },
            ],
          },
        ]}
      />

      <ConfirmActionDialog
        open={Boolean(pendingBulkStatus)}
        title={
          pendingBulkStatus?.status === ProductStatus.ARCHIVED
            ? t("bulk.archiveTitle", { count: selectedActiveCount })
            : t("bulk.restoreTitle", { count: selectedArchivedCount })
        }
        description={t("bulk.statusDescription", {
          count: pendingBulkStatus?.sets.length ?? 0,
        })}
        confirmLabel={
          pendingBulkStatus?.status === ProductStatus.ARCHIVED
            ? t("archiveSet")
            : t("restoreSet")
        }
        pendingLabel={t("savingAllChanges")}
        errorTitle={t("actionErrorTitle")}
        isPending={bulkStatusMutation.isPending}
        error={bulkStatusMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingBulkStatus(null);
        }}
        onConfirm={handleConfirmBulkStatus}
      />

      <CreateSetDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(createdProductId) => {
          if (createdProductId) {
            router.push(`/sets/${encodeURIComponent(createdProductId)}`);
          }
        }}
      />

      <ConfirmActionDialog
        open={Boolean(pendingArchive)}
        title={
          isArchivingPending
            ? t("archiveConfirmTitle")
            : t("restoreConfirmTitle")
        }
        description={
          isArchivingPending
            ? t("archiveConfirmDescription", {
                name: pendingArchive?.name ?? "",
              })
            : t("restoreConfirmDescription", {
                name: pendingArchive?.name ?? "",
              })
        }
        confirmLabel={isArchivingPending ? t("archiveSet") : t("restoreSet")}
        pendingLabel={t("savingAllChanges")}
        errorTitle={t("actionErrorTitle")}
        isPending={bulkStatusMutation.isPending}
        error={bulkStatusMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingArchive(null);
        }}
        onConfirm={handleConfirmArchive}
      />

      <ConfirmActionDialog
        open={Boolean(pendingDelete)}
        title={t("deleteConfirmTitle")}
        description={t("deleteConfirmDescription", {
          name: pendingDelete?.name ?? "",
          sku: pendingDelete?.variants[0]?.sku ?? "",
        })}
        confirmLabel={t("deleteSet")}
        pendingLabel={t("savingAllChanges")}
        errorTitle={t("actionErrorTitle")}
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
