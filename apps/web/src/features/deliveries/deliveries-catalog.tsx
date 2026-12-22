"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { DeliverySummary } from "@openbase/contracts";
import { PackagePlus, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  DataTableEmptyState,
  DataTablePageSizeSelect,
  DataTableSkeleton,
  DataTableToolbar,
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
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Button } from "@/components/ui/button";
import { isApiProblemError } from "@/lib/api/errors";
import { prefetchDeliveriesList } from "@/lib/prefetch";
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
  const tCommon = useTranslations("common");
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [datePreset, setDatePreset] = useState<DatePreset>("ALL");
  const [pageSize, setPageSize] = useState<TablePageSizeSetting>(
    DEFAULT_TABLE_PAGE_SIZE,
  );
  const [pendingDelete, setPendingDelete] = useState<DeliverySummary | null>(
    null,
  );

  const receivedFrom = computeDateFrom(datePreset);
  const filtersKey = `${debouncedSearch}:${datePreset}`;

  const deliveriesQuery = useInfiniteDeliveries({
    search: debouncedSearch || undefined,
    receivedFrom,
    limit: resolveQueryLimit(pageSize),
  });
  const totalCount = deliveriesQuery.data?.pages[0]?.pageInfo.totalCount;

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

  const activeFilterCount =
    (debouncedSearch ? 1 : 0) + (datePreset !== "ALL" ? 1 : 0);

  const handleClearFilters = () => {
    setSearch("");
    setDatePreset("ALL");
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteMutation.mutateAsync(pendingDelete.id);
      toast.success(
        t("deleteSuccessTitle"),
        t("deleteSuccessDescription", { number: pendingDelete.number }),
      );
      setPendingDelete(null);
    } catch (err) {
      toast.error(
        t("deleteErrorTitle"),
        isApiProblemError(err) ? (err.detail ?? err.title) : String(err),
      );
    }
  };

  if (user && !canWriteInventory) {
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

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageDescription")}
        actions={
          <Button
            size="sm"
            nativeButton={false}
            render={<Link href="/deliveries/new" />}
          >
            <Plus aria-hidden="true" className="size-4" />
            <span>{t("newDelivery")}</span>
          </Button>
        }
      />

      <DataTableToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("searchPlaceholder")}
        searchAriaLabel={t("searchPlaceholder")}
        activeFilterCount={activeFilterCount}
        onClearFilters={handleClearFilters}
        pills={
          <UnderlineTabBar
            ariaLabel={t("pageTitle")}
            items={[
              {
                id: "all",
                label: t("dateFilters.all"),
                active: datePreset === "ALL",
                onSelect: () => setDatePreset("ALL"),
                onPrefetch: () =>
                  prefetchDeliveriesList(queryClient, {
                    search: debouncedSearch || undefined,
                    receivedFrom: computeDateFrom("ALL"),
                    limit: resolveQueryLimit(pageSize),
                  }),
              },
              {
                id: "today",
                label: t("dateFilters.today"),
                active: datePreset === "TODAY",
                onSelect: () => setDatePreset("TODAY"),
                onPrefetch: () =>
                  prefetchDeliveriesList(queryClient, {
                    search: debouncedSearch || undefined,
                    receivedFrom: computeDateFrom("TODAY"),
                    limit: resolveQueryLimit(pageSize),
                  }),
              },
              {
                id: "7d",
                label: t("dateFilters.last7Days"),
                active: datePreset === "7D",
                onSelect: () => setDatePreset("7D"),
                onPrefetch: () =>
                  prefetchDeliveriesList(queryClient, {
                    search: debouncedSearch || undefined,
                    receivedFrom: computeDateFrom("7D"),
                    limit: resolveQueryLimit(pageSize),
                  }),
              },
              {
                id: "30d",
                label: t("dateFilters.last30Days"),
                active: datePreset === "30D",
                onSelect: () => setDatePreset("30D"),
                onPrefetch: () =>
                  prefetchDeliveriesList(queryClient, {
                    search: debouncedSearch || undefined,
                    receivedFrom: computeDateFrom("30D"),
                    limit: resolveQueryLimit(pageSize),
                  }),
              },
            ]}
          />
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
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/deliveries/new" />}
            >
              <Plus aria-hidden="true" className="size-4" />
              <span>{t("newDelivery")}</span>
            </Button>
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
        description={t("deleteConfirmDescription", {
          qty: pendingDelete?.totalQuantity ?? 0,
        })}
        confirmLabel={t("deleteConfirmButton")}
        pendingLabel={t("deletingButton")}
        errorTitle={t("deleteErrorTitle")}
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
