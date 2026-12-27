"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { DeliveryStatus, type DeliverySummary } from "@openbase/contracts";
import { PackagePlus, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  DataTableEmptyState,
  DataTablePageSizeSelect,
  DataTableSkeleton,
  DataTableToolbar,
  FilterChip,
  FilterOptionButton,
  resolveQueryLimit,
  useTablePageSize,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { useAuth } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { useDebouncedValue } from "@/components/openbase/entity-picker-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { QueryNoticeCard } from "@/components/openbase/query-state-cards";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { useHumanError } from "@/lib/api/use-human-error";
import { cn } from "@/lib/utils";
import { DeliveriesTable } from "./deliveries-table";
import {
  useDeleteDeliveryMutation,
  useInfiniteDeliveries,
} from "./use-deliveries-queries";

type DatePreset = "ALL" | "TODAY" | "7D" | "30D";

function computeDateFrom(preset: DatePreset): string | undefined {
  if (preset === "ALL") {
    return undefined;
  }
  const now = new Date();
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  if (preset === "7D") {
    start.setDate(start.getDate() - 6);
  } else if (preset === "30D") {
    start.setDate(start.getDate() - 29);
  }
  return start.toISOString();
}

export function DeliveriesCatalog() {
  const t = useTranslations("deliveries");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const { presentError } = useHumanError();
  const { user } = useAuth();
  const canReadInventory = Boolean(user?.scopes.includes("inventory:read"));
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
  const canReceiveDeliveries =
    canWriteInventory || Boolean(user?.scopes.includes("deliveries:receive"));

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [statusFilter, setStatusFilter] = useState<DeliveryStatus | null>(null);
  const [datePreset, setDatePreset] = useState<DatePreset>("ALL");
  const [pageSize, setPageSize] = useState<TablePageSizeSetting>(
    DEFAULT_TABLE_PAGE_SIZE,
  );
  const [pendingDelete, setPendingDelete] = useState<DeliverySummary | null>(
    null,
  );

  const receivedFrom = computeDateFrom(datePreset);
  const filtersKey = `${debouncedSearch}:${statusFilter ?? "ALL"}:${datePreset}`;

  const deliveriesQuery = useInfiniteDeliveries({
    status: statusFilter ?? undefined,
    search: debouncedSearch || undefined,
    receivedFrom,
    limit: resolveQueryLimit(pageSize),
  });
  const totalCount = deliveriesQuery.data?.pages[0]?.pageInfo.totalCount;
  const counts = deliveriesQuery.data?.pages[0]?.counts;

  const deleteMutation = useDeleteDeliveryMutation();

  const deliveries = useMemo(
    () => deliveriesQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [deliveriesQuery.data],
  );
  const { isLoadingAll, reachedCap, stopLoadingAll } = useTablePageSize({
    setting: pageSize,
    filtersKey,
    hasNextPage: Boolean(deliveriesQuery.hasNextPage),
    isFetchingNextPage: deliveriesQuery.isFetchingNextPage,
    isFetchNextPageError: deliveriesQuery.isFetchNextPageError,
    loadedCount: deliveries.length,
    fetchNextPage: deliveriesQuery.fetchNextPage,
  });

  const panelFilterCount =
    (statusFilter !== null ? 1 : 0) + (datePreset !== "ALL" ? 1 : 0);
  const activeFilterCount = (debouncedSearch ? 1 : 0) + panelFilterCount;

  const handleClearFilters = () => {
    setSearch("");
    setStatusFilter(null);
    setDatePreset("ALL");
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteMutation.mutateAsync(pendingDelete.id);
      toast.success(
        t("deleteSuccessTitle"),
        pendingDelete.status === DeliveryStatus.DRAFT
          ? t("deleteDraftSuccessDescription", { number: pendingDelete.number })
          : t("deleteSuccessDescription", { number: pendingDelete.number }),
      );
      setPendingDelete(null);
    } catch (err) {
      toast.error(
        t("deleteErrorTitle"),
        presentError(err, { operationKind: "write" }).description,
      );
    }
  };

  if (user && !canReadInventory) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageDescription")} />
        <QueryNoticeCard
          icon={<ShieldAlert aria-hidden="true" className="size-4" />}
          title={t("noAccessTitle")}
          description={t("noAccessDescription")}
        />
      </div>
    );
  }

  const statusChipLabel =
    statusFilter === DeliveryStatus.DRAFT
      ? t("status.DRAFT")
      : statusFilter === DeliveryStatus.RECEIVED
        ? t("status.RECEIVED")
        : "";
  const dateChipLabel =
    datePreset === "TODAY"
      ? t("dateFilters.today")
      : datePreset === "7D"
        ? t("dateFilters.last7Days")
        : datePreset === "30D"
          ? t("dateFilters.last30Days")
          : "";

  const activeFilterChips =
    panelFilterCount > 0 ? (
      <>
        {statusFilter !== null ? (
          <FilterChip
            label={t("filters.statusLabel")}
            value={statusChipLabel}
            removeAriaLabel={tTable("removeFilter", { label: statusChipLabel })}
            onRemove={() => setStatusFilter(null)}
          />
        ) : null}
        {datePreset !== "ALL" ? (
          <FilterChip
            label={t("filters.dateLabel")}
            value={dateChipLabel}
            removeAriaLabel={tTable("removeFilter", { label: dateChipLabel })}
            onRemove={() => setDatePreset("ALL")}
          />
        ) : null}
      </>
    ) : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageDescription")}
        actions={
          canWriteInventory ? (
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/deliveries/new" />}
            >
              <Plus aria-hidden="true" className="size-4" />
              <span>{t("newDelivery")}</span>
            </Button>
          ) : undefined
        }
      />

      <DataTableToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("searchPlaceholder")}
        searchAriaLabel={t("searchPlaceholder")}
        activeFilterCount={activeFilterCount}
        onClearFilters={handleClearFilters}
        filterPanelActiveCount={panelFilterCount}
        activeFilterChips={activeFilterChips}
        filterPanel={
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-foreground">
                {t("filters.statusLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <FilterOptionButton
                  label={
                    counts
                      ? t("filters.allWithCount", { count: counts.all })
                      : t("filters.allStatuses")
                  }
                  selected={statusFilter === null}
                  onClick={() => setStatusFilter(null)}
                />
                <FilterOptionButton
                  label={
                    counts
                      ? t("filters.plannedWithCount", { count: counts.draft })
                      : t("status.DRAFT")
                  }
                  selected={statusFilter === DeliveryStatus.DRAFT}
                  onClick={() =>
                    setStatusFilter(
                      statusFilter === DeliveryStatus.DRAFT
                        ? null
                        : DeliveryStatus.DRAFT,
                    )
                  }
                />
                <FilterOptionButton
                  label={
                    counts
                      ? t("filters.receivedWithCount", {
                          count: counts.received,
                        })
                      : t("status.RECEIVED")
                  }
                  selected={statusFilter === DeliveryStatus.RECEIVED}
                  onClick={() =>
                    setStatusFilter(
                      statusFilter === DeliveryStatus.RECEIVED
                        ? null
                        : DeliveryStatus.RECEIVED,
                    )
                  }
                />
              </div>
            </div>

            <div className="space-y-2 border-t pt-3.5">
              <span className="block text-xs font-semibold text-foreground">
                {t("filters.dateLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <FilterOptionButton
                  label={t("dateFilters.all")}
                  selected={datePreset === "ALL"}
                  onClick={() => setDatePreset("ALL")}
                />
                <FilterOptionButton
                  label={t("dateFilters.today")}
                  selected={datePreset === "TODAY"}
                  onClick={() => setDatePreset("TODAY")}
                />
                <FilterOptionButton
                  label={t("dateFilters.last7Days")}
                  selected={datePreset === "7D"}
                  onClick={() => setDatePreset("7D")}
                />
                <FilterOptionButton
                  label={t("dateFilters.last30Days")}
                  selected={datePreset === "30D"}
                  onClick={() => setDatePreset("30D")}
                />
              </div>
            </div>
          </div>
        }
        trailingMeta={
          <DataTablePageSizeSelect
            value={pageSize}
            onChange={setPageSize}
            totalCount={totalCount}
            loadedCount={deliveries.length}
            isLoadingAll={isLoadingAll}
            reachedCap={reachedCap}
            onStopLoadingAll={stopLoadingAll}
          />
        }
      />

      {deliveriesQuery.isPending ? (
        <DataTableSkeleton loadingLabel={t("pageTitle")} />
      ) : deliveriesQuery.error ? (
        <ProblemAlert
          error={deliveriesQuery.error}
          operationKind="read"
          showIcon
          className="rounded-xl p-4 text-sm"
          title={t("loadErrorTitle")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void deliveriesQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : deliveries.length === 0 ? (
        <DataTableEmptyState
          icon={<PackagePlus aria-hidden="true" className="size-5" />}
          hasActiveFilters={activeFilterCount > 0}
          initialTitle={t("emptyTitle")}
          initialDescription={t("emptyDescription")}
          initialAction={
            canWriteInventory ? (
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/deliveries/new" />}
              >
                <Plus aria-hidden="true" className="size-4" />
                <span>{t("newDelivery")}</span>
              </Button>
            ) : undefined
          }
          onClearFilters={handleClearFilters}
        />
      ) : (
        <div
          className={cn(
            deliveriesQuery.isPlaceholderData &&
              "opacity-60 transition-opacity",
          )}
        >
          <DeliveriesTable
            deliveries={deliveries}
            totalCount={totalCount}
            canWriteInventory={canWriteInventory}
            canReceiveDeliveries={canReceiveDeliveries}
            hasNextPage={Boolean(deliveriesQuery.hasNextPage)}
            isFetchingNextPage={deliveriesQuery.isFetchingNextPage}
            onLoadMore={() => void deliveriesQuery.fetchNextPage()}
            onDelete={(delivery) => {
              deleteMutation.reset();
              setPendingDelete(delivery);
            }}
          />
        </div>
      )}

      <ConfirmActionDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={t("deleteConfirmTitle", {
          number: pendingDelete?.number ?? "",
        })}
        description={
          pendingDelete?.status === DeliveryStatus.DRAFT
            ? t("deleteDraftConfirmDescription")
            : t("deleteConfirmDescription", {
                qty: pendingDelete?.totalQuantity ?? 0,
              })
        }
        confirmLabel={
          pendingDelete?.status === DeliveryStatus.DRAFT
            ? t("deleteDraft")
            : t("deleteConfirmButton")
        }
        pendingLabel={t("deletingButton")}
        errorTitle={t("deleteErrorTitle")}
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
