"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  IntegrationStatus,
  IntegrationType,
  type OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { getCourierProviderDescriptor } from "@openbase/integrations-core/eligibility";
import { RefreshCw, ShoppingCart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTableEmptyState,
  DataTableSkeleton,
  resolveQueryLimit,
  useEntitySelection,
  useTablePageSize,
} from "@/components/data-table";
import { useAuth } from "@/components/layout/auth-context";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { isApiProblemError } from "@/lib/api/errors";
import { useOrdersBatchActions } from "./use-orders-batch-actions";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";
import { BatchStatusBar } from "./batch-status-bar";
import {
  buildOrderDetailHref,
  buildOrdersUrl,
  hasActiveOrderFilters,
  parseOrdersSearchParams,
  serializeOrderFiltersKey,
  type OrdersUrlPatch,
} from "./filters";
import { OrdersBlockList } from "./orders-block-list";
import { OrdersTable } from "./orders-table";
import { OrdersToolbar } from "./orders-toolbar";
import { StatusTransitionDialog } from "./status-transition-dialog";
import { WzaPickupDialog } from "./wza-pickup-dialog";
import {
  useBatchUpdateOrderStatusMutation,
  useIntegrationsFilterQuery,
  useOrdersInfiniteQuery,
  useSyncMarketplaceOrdersMutation,
  useUpdateOrderStatusMutation,
} from "./use-orders-queries";

type PendingTransition =
  | {
      readonly kind: "single";
      readonly order: OrderSummary;
      readonly targetStatus: OrderStatus;
    }
  | {
      readonly kind: "batch";
      readonly orders: readonly OrderSummary[];
      readonly targetStatus: OrderStatus;
    };

export interface OrdersInboxProps {
  readonly canSyncOrders?: boolean;
  readonly showHeader?: boolean;
}

export function OrdersInbox({
  canSyncOrders,
  showHeader = false,
}: OrdersInboxProps) {
  const locale = useLocale();
  const { user } = useAuth();
  const resolvedCanSyncOrders =
    canSyncOrders ?? Boolean(user?.scopes.includes("integrations:write"));
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/orders";
  const searchParams = useSearchParams();

  const {
    filters,
    pageSize,
    orderId: legacyOrderId,
  } = useMemo(() => parseOrdersSearchParams(searchParams), [searchParams]);
  const filtersKey = useMemo(
    () => serializeOrderFiltersKey(filters),
    [filters],
  );

  // Preserve backward compatibility for legacy /orders?orderId=<id> links.
  useEffect(() => {
    if (legacyOrderId) {
      router.replace(`/orders/${encodeURIComponent(legacyOrderId)}`, {
        scroll: false,
      });
    }
  }, [legacyOrderId, router]);

  const { rowSelection, onRowSelectionChange, clearSelection } =
    useEntitySelection(filtersKey);
  const ordersViewMode = useUiStore((state) => state.ordersViewMode);
  const setOrdersViewMode = useUiStore((state) => state.setOrdersViewMode);
  const [pendingTransition, setPendingTransition] =
    useState<PendingTransition | null>(null);
  const [wzaPickupOrderIds, setWzaPickupOrderIds] = useState<readonly string[]>(
    [],
  );

  const ordersQuery = useOrdersInfiniteQuery({
    ...filters,
    limit: resolveQueryLimit(pageSize),
  });
  const totalCount = ordersQuery.data?.pages[0]?.pageInfo.totalCount;
  const integrationsQuery = useIntegrationsFilterQuery();
  const singleMutation = useUpdateOrderStatusMutation();
  const batchMutation = useBatchUpdateOrderStatusMutation();
  const syncMutation = useSyncMarketplaceOrdersMutation();

  const {
    mutate: mutateSingle,
    reset: resetSingle,
    isPending: isSinglePending,
    error: singleError,
  } = singleMutation;
  const {
    mutate: mutateBatch,
    reset: resetBatch,
    isPending: isBatchPending,
    error: batchError,
  } = batchMutation;

  const loadedOrders = useMemo(
    () => ordersQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [ordersQuery.data],
  );
  const { isLoadingAll, reachedCap, stopLoadingAll } = useTablePageSize({
    setting: pageSize,
    filtersKey,
    hasNextPage: Boolean(ordersQuery.hasNextPage),
    isFetchingNextPage: ordersQuery.isFetchingNextPage,
    isFetchNextPageError: ordersQuery.isFetchNextPageError,
    loadedCount: loadedOrders.length,
    fetchNextPage: ordersQuery.fetchNextPage,
  });

  const tabCounts = ordersQuery.data?.pages[0]?.counts;

  const integrations = useMemo(
    () => integrationsQuery.data?.data ?? [],
    [integrationsQuery.data],
  );

  const activeCourierDescriptors = useMemo(
    () =>
      integrations
        .filter(
          (item) =>
            item.type === IntegrationType.COURIER &&
            item.status === IntegrationStatus.ACTIVE,
        )
        .map((item) => getCourierProviderDescriptor(item.provider)),
    [integrations],
  );
  const supportsProtocolPdf = activeCourierDescriptors.some(
    (descriptor) => descriptor.supportsProtocolPdf,
  );
  const supportsPickupScheduling = activeCourierDescriptors.some(
    (descriptor) => descriptor.supportsPickupScheduling,
  );

  const activeMarketplaceIntegrations = useMemo(
    () =>
      integrations.filter(
        (item) =>
          item.type === IntegrationType.MARKETPLACE &&
          item.status === IntegrationStatus.ACTIVE,
      ),
    [integrations],
  );

  const allegroIds = useMemo(
    () =>
      new Set(
        integrations
          .filter((item) => item.provider === "ALLEGRO")
          .map((item) => item.id),
      ),
    [integrations],
  );
  const integrationNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const integration of integrations) {
      map.set(integration.id, integration.name);
    }
    return map;
  }, [integrations]);

  const selectedOrders = useMemo(
    () => loadedOrders.filter((order) => Boolean(rowSelection[order.id])),
    [loadedOrders, rowSelection],
  );

  const handleFilterChange = useCallback(
    (patch: OrdersUrlPatch, mode: "push" | "replace") => {
      const nextUrl = buildOrdersUrl(pathname, searchParams, patch);
      if (mode === "push") {
        router.push(nextUrl, { scroll: false });
      } else {
        router.replace(nextUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const handleClearFilters = useCallback(() => {
    const nextUrl = buildOrdersUrl(pathname, searchParams, {
      status: null,
      statusGroup: null,
      paymentStatus: null,
      integrationId: null,
      search: null,
      createdFrom: null,
      createdTo: null,
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleSyncOrders = useCallback(() => {
    const targetIds = filters.integrationId
      ? activeMarketplaceIntegrations
          .filter((item) => item.id === filters.integrationId)
          .map((item) => item.id)
      : activeMarketplaceIntegrations.map((item) => item.id);

    if (targetIds.length === 0) {
      return;
    }

    syncMutation.mutate(targetIds, {
      onSuccess: () => {
        toast.success(
          tOrders("toasts.syncStartedTitle"),
          tOrders("toasts.syncStartedDescription"),
        );
      },
      onError: (err) => {
        toast.error(
          tOrders("toasts.syncFailedTitle"),
          isApiProblemError(err) ? (err.detail ?? err.title) : err.message,
        );
      },
    });
  }, [
    activeMarketplaceIntegrations,
    filters.integrationId,
    syncMutation,
    tOrders,
    toast,
  ]);

  const {
    isPrintingLabels,
    handlePrintBatchLabels,
    handleDownloadWzaProtocol,
    handleScheduleWzaPickup,
    handlePrintPickingList,
    handleExportSelectedCsv,
  } = useOrdersBatchActions({
    selectedOrders,
    onOpenWzaPickup: setWzaPickupOrderIds,
  });

  const handleRequestSingleTransition = useCallback(
    (order: OrderSummary, targetStatus: OrderStatus) => {
      resetSingle();
      resetBatch();
      setPendingTransition({ kind: "single", order, targetStatus });
    },
    [resetBatch, resetSingle],
  );

  const handleRequestBatchTransition = useCallback(
    (targetStatus: OrderStatus) => {
      resetSingle();
      resetBatch();
      setPendingTransition({
        kind: "batch",
        orders: selectedOrders,
        targetStatus,
      });
    },
    [resetBatch, resetSingle, selectedOrders],
  );

  const handleConfirmTransition = useCallback(
    (reason?: string) => {
      if (!pendingTransition) {
        return;
      }

      if (pendingTransition.kind === "single") {
        mutateSingle(
          {
            orderId: pendingTransition.order.id,
            payload: {
              status: pendingTransition.targetStatus,
              ...(reason ? { reason } : {}),
            },
          },
          {
            onSuccess: () => {
              setPendingTransition(null);
            },
          },
        );
        return;
      }

      mutateBatch(
        {
          orderIds: pendingTransition.orders.map((order) => order.id),
          status: pendingTransition.targetStatus,
          ...(reason ? { reason } : {}),
        },
        {
          onSuccess: () => {
            setPendingTransition(null);
            clearSelection();
          },
        },
      );
    },
    [clearSelection, mutateBatch, mutateSingle, pendingTransition],
  );

  const getDetailHref = useCallback(
    (order: OrderSummary) => buildOrderDetailHref(order.id, searchParams),
    [searchParams],
  );

  const activeError = ordersQuery.error;
  const isAuthError =
    isApiProblemError(activeError) && activeError.status === 401;
  const isForbiddenError =
    isApiProblemError(activeError) && activeError.status === 403;

  const dialogPending =
    pendingTransition?.kind === "batch" ? isBatchPending : isSinglePending;
  const dialogError =
    pendingTransition?.kind === "batch" ? batchError : singleError;

  const syncControl =
    resolvedCanSyncOrders && activeMarketplaceIntegrations.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={syncMutation.isPending}
          onClick={handleSyncOrders}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn("size-3.5", syncMutation.isPending && "animate-spin")}
          />
          <span>
            {syncMutation.isPending
              ? tOrders("toolbar.syncingOrders")
              : tOrders("toolbar.syncOrders")}
          </span>
        </Button>
      </div>
    ) : null;

  const controls = (
    <div className="flex flex-wrap gap-2">
      {user?.scopes.includes("orders:write") &&
        user.scopes.includes("inventory:read") && (
          <Button onClick={() => router.push("/orders/new")}>
            {locale === "pl" ? "Dodaj zamówienie" : "Add order"}
          </Button>
        )}
      {syncControl}
    </div>
  );
  return (
    <div className={cn("space-y-6", selectedOrders.length > 0 && "pb-20")}>
      {showHeader ? (
        <PageHeader
          title={tOrders("pageTitle")}
          description={tOrders("pageSubtitle")}
          actions={controls}
        />
      ) : null}

      <OrdersToolbar
        filters={filters}
        counts={tabCounts}
        integrations={integrations}
        integrationsError={integrationsQuery.error}
        actions={!showHeader ? controls : undefined}
        viewMode={ordersViewMode}
        onViewModeChange={setOrdersViewMode}
        pageSize={pageSize}
        onPageSizeChange={(next) =>
          handleFilterChange({ pageSize: next }, "push")
        }
        totalCount={totalCount}
        loadedCount={loadedOrders.length}
        isLoadingAll={isLoadingAll}
        reachedCap={reachedCap}
        onStopLoadingAll={stopLoadingAll}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
      />

      {ordersQuery.isPending ? (
        <DataTableSkeleton loadingLabel={tOrders("pageTitle")} />
      ) : activeError ? (
        <ProblemAlert
          error={activeError}
          showIcon
          className="rounded-xl p-4 text-sm"
          title={
            isAuthError
              ? tOrders("errors.authRequiredTitle")
              : isForbiddenError
                ? tOrders("errors.forbiddenTitle")
                : isApiProblemError(activeError)
                  ? activeError.title
                  : tOrders("errors.loadFailedTitle")
          }
          hint={isAuthError ? tOrders("errors.authRequiredHint") : undefined}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void ordersQuery.refetch();
              }}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : loadedOrders.length === 0 ? (
        <DataTableEmptyState
          icon={<ShoppingCart className="size-5" />}
          hasActiveFilters={hasActiveOrderFilters(filters)}
          initialTitle={tOrders("empty.initialTitle")}
          initialDescription={tOrders("empty.initialDescription")}
          filteredTitle={tOrders("empty.filteredTitle")}
          filteredDescription={tOrders("empty.filteredDescription")}
          onClearFilters={handleClearFilters}
        />
      ) : ordersViewMode === "blocks" ? (
        <div
          className={cn(
            ordersQuery.isPlaceholderData && "opacity-60 transition-opacity",
          )}
        >
          <OrdersBlockList
            orders={loadedOrders}
            integrationNames={integrationNames}
            allegroIds={allegroIds}
            rowSelection={rowSelection}
            onRowSelectionChange={onRowSelectionChange}
            hasNextPage={Boolean(ordersQuery.hasNextPage)}
            isFetchingNextPage={ordersQuery.isFetchingNextPage}
            onLoadMore={() => {
              void ordersQuery.fetchNextPage();
            }}
            getDetailHref={getDetailHref}
          />
        </div>
      ) : (
        <div
          className={cn(
            ordersQuery.isPlaceholderData && "opacity-60 transition-opacity",
          )}
        >
          <OrdersTable
            orders={loadedOrders}
            integrationNames={integrationNames}
            allegroIds={allegroIds}
            rowSelection={rowSelection}
            onRowSelectionChange={onRowSelectionChange}
            hasNextPage={Boolean(ordersQuery.hasNextPage)}
            isFetchingNextPage={ordersQuery.isFetchingNextPage}
            onLoadMore={() => {
              void ordersQuery.fetchNextPage();
            }}
            getDetailHref={getDetailHref}
            onRequestStatusTransition={handleRequestSingleTransition}
          />
        </div>
      )}

      <BatchStatusBar
        selectedOrders={selectedOrders}
        loadedCount={loadedOrders.length}
        isPending={isBatchPending}
        isPrintingLabels={isPrintingLabels}
        onSelectTransition={handleRequestBatchTransition}
        onClearSelection={clearSelection}
        onExportSelectedCsv={handleExportSelectedCsv}
        onPrintBatchLabels={() => {
          void handlePrintBatchLabels();
        }}
        onPrintPickingList={handlePrintPickingList}
        onDownloadWzaProtocol={
          supportsProtocolPdf
            ? () => {
                void handleDownloadWzaProtocol();
              }
            : undefined
        }
        onScheduleWzaPickup={
          supportsPickupScheduling ? handleScheduleWzaPickup : undefined
        }
      />

      <WzaPickupDialog
        open={wzaPickupOrderIds.length > 0}
        orderIds={wzaPickupOrderIds}
        onOpenChange={(open) => {
          if (!open) {
            setWzaPickupOrderIds([]);
          }
        }}
      />

      <StatusTransitionDialog
        open={Boolean(pendingTransition)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingTransition(null);
          }
        }}
        targetStatus={pendingTransition?.targetStatus ?? null}
        orderCount={
          pendingTransition?.kind === "batch"
            ? pendingTransition.orders.length
            : 1
        }
        orderLabel={
          pendingTransition?.kind === "single"
            ? pendingTransition.order.externalOrderId
            : undefined
        }
        targetOrders={
          pendingTransition?.kind === "batch"
            ? pendingTransition.orders
            : pendingTransition?.kind === "single"
              ? [pendingTransition.order]
              : []
        }
        isPending={dialogPending}
        error={dialogError}
        onConfirm={handleConfirmTransition}
      />
    </div>
  );
}
