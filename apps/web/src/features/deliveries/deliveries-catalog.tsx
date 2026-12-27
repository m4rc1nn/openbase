"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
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
  parsePageSizeParam,
  resolveQueryLimit,
  serializePageSizeParam,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { useAuth } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { QueryNoticeCard } from "@/components/openbase/query-state-cards";
import { useToast } from "@/components/openbase/toast-provider";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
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

function parseDeliveryStatusParam(raw: string | null): DeliveryStatus | null {
  if (raw === DeliveryStatus.DRAFT) return DeliveryStatus.DRAFT;
  if (raw === DeliveryStatus.RECEIVED) return DeliveryStatus.RECEIVED;
  return null;
}

function parseDatePresetParam(raw: string | null): DatePreset {
  if (raw === "TODAY" || raw === "7D" || raw === "30D") return raw;
  return "ALL";
}

export function DeliveriesCatalog() {
  const t = useTranslations("deliveries");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/deliveries";
  const searchParams = useSearchParams();
  const { presentError } = useHumanError();
  const { user } = useAuth();
  const canReadInventory = Boolean(user?.scopes.includes("inventory:read"));
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
  const canReceiveDeliveries =
    canWriteInventory || Boolean(user?.scopes.includes("deliveries:receive"));

  const search = searchParams.get("search") ?? "";
  const statusFilter = parseDeliveryStatusParam(searchParams.get("status"));
  const datePreset = parseDatePresetParam(searchParams.get("date"));
  const pageSize = parsePageSizeParam(searchParams.get("limit"));
  const [pendingDelete, setPendingDelete] = useState<DeliverySummary | null>(
    null,
  );

  const updateUrl = useCallback(
    (
      patch: {
        readonly search?: string | null;
        readonly status?: DeliveryStatus | null;
        readonly date?: DatePreset | null;
        readonly pageSize?: TablePageSizeSetting | null;
      },
      mode: "push" | "replace",
    ) => {
      const next = new URLSearchParams(searchParams.toString());
      const apply = (key: string, value: string | null | undefined) => {
        if (value === undefined) return;
        if (value === null || value.trim().length === 0) {
          next.delete(key);
        } else {
          next.set(key, value.trim());
        }
      };
      apply("search", patch.search);
      apply("status", patch.status);
      apply("date", patch.date === "ALL" ? null : patch.date);
      if (patch.pageSize !== undefined) {
        const serialized =
          patch.pageSize === null
            ? serializePageSizeParam(DEFAULT_TABLE_PAGE_SIZE)
            : serializePageSizeParam(patch.pageSize);
        apply("limit", serialized);
      }
      const query = next.toString();
      const target = query.length > 0 ? `${pathname}?${query}` : pathname;
      if (mode === "push") {
        router.push(target, { scroll: false });
      } else {
        router.replace(target, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const receivedFrom = computeDateFrom(datePreset);

  const deliveriesQuery = useInfiniteDeliveries({
    status: statusFilter ?? undefined,
    search: search.trim() || undefined,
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

  const panelFilterCount = datePreset !== "ALL" ? 1 : 0;
  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (statusFilter !== null ? 1 : 0) +
    panelFilterCount;

  const handleClearFilters = () => {
    updateUrl({ search: null, status: null, date: null }, "push");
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
      <FilterChip
        label={t("filters.dateLabel")}
        value={dateChipLabel}
        removeAriaLabel={tTable("removeFilter", { label: dateChipLabel })}
        onRemove={() => updateUrl({ date: null }, "push")}
      />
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
        onSearchChange={(val) => updateUrl({ search: val || null }, "replace")}
        searchPlaceholder={t("searchPlaceholder")}
        searchAriaLabel={t("searchPlaceholder")}
        activeFilterCount={activeFilterCount}
        onClearFilters={handleClearFilters}
        pills={
          <UnderlineTabBar<"ALL" | DeliveryStatus>
            ariaLabel={t("filters.statusLabel")}
            items={[
              {
                id: "ALL",
                label: t("filters.allStatuses"),
                count: counts?.all,
                active: statusFilter === null,
                onSelect: () => updateUrl({ status: null }, "push"),
              },
              {
                id: DeliveryStatus.DRAFT,
                label: t("status.DRAFT"),
                count: counts?.draft,
                active: statusFilter === DeliveryStatus.DRAFT,
                onSelect: () =>
                  updateUrl({ status: DeliveryStatus.DRAFT }, "push"),
              },
              {
                id: DeliveryStatus.RECEIVED,
                label: t("status.RECEIVED"),
                count: counts?.received,
                active: statusFilter === DeliveryStatus.RECEIVED,
                onSelect: () =>
                  updateUrl({ status: DeliveryStatus.RECEIVED }, "push"),
              },
            ]}
          />
        }
        filterPanelActiveCount={panelFilterCount}
        activeFilterChips={activeFilterChips}
        filterPanel={
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-foreground">
              {t("filters.dateLabel")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <FilterOptionButton
                label={t("dateFilters.all")}
                selected={datePreset === "ALL"}
                onClick={() => updateUrl({ date: null }, "push")}
              />
              <FilterOptionButton
                label={t("dateFilters.today")}
                selected={datePreset === "TODAY"}
                onClick={() => updateUrl({ date: "TODAY" }, "push")}
              />
              <FilterOptionButton
                label={t("dateFilters.last7Days")}
                selected={datePreset === "7D"}
                onClick={() => updateUrl({ date: "7D" }, "push")}
              />
              <FilterOptionButton
                label={t("dateFilters.last30Days")}
                selected={datePreset === "30D"}
                onClick={() => updateUrl({ date: "30D" }, "push")}
              />
            </div>
          </div>
        }
        trailingMeta={
          <DataTablePageSizeSelect
            value={pageSize}
            onChange={(next) => updateUrl({ pageSize: next }, "push")}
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
