"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  IntegrationStatus,
  IntegrationType,
  extractOrderOperationalSignals,
  type OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { RefreshCw, ShoppingCart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTableEmptyState,
  DataTableSkeleton,
  useEntitySelection,
} from "@/components/data-table";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { isApiProblemError } from "@/lib/api/errors";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { formatTimestamp } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { BatchStatusBar } from "./batch-status-bar";
import {
  buildOrderDetailHref,
  buildOrdersUrl,
  hasActiveOrderFilters,
  parseOrdersSearchParams,
  serializeOrderFiltersKey,
  type OrdersUrlPatch,
} from "./filters";
import { OrderExpandedRow } from "./order-expanded-row";
import { OrdersTable } from "./orders-table";
import { OrdersToolbar } from "./orders-toolbar";
import { StatusTransitionDialog } from "./status-transition-dialog";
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
  canSyncOrders = false,
  showHeader = false,
}: OrdersInboxProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/orders";
  const searchParams = useSearchParams();

  const { filters, orderId: legacyOrderId } = useMemo(
    () => parseOrdersSearchParams(searchParams),
    [searchParams],
  );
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
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [pendingTransition, setPendingTransition] =
    useState<PendingTransition | null>(null);

  const ordersQuery = useOrdersInfiniteQuery(filters);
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

  const tabCounts = ordersQuery.data?.pages[0]?.counts;

  const integrations = useMemo(
    () => integrationsQuery.data?.data ?? [],
    [integrationsQuery.data],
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

  const lastMarketplaceSyncAt = useMemo(() => {
    let latestMs = Number.NEGATIVE_INFINITY;
    let latestIso: string | null = null;
    for (const integration of activeMarketplaceIntegrations) {
      if (!integration.lastSyncAt) {
        continue;
      }
      const parsed = Date.parse(integration.lastSyncAt);
      if (!Number.isNaN(parsed) && parsed > latestMs) {
        latestMs = parsed;
        latestIso = integration.lastSyncAt;
      }
    }
    return latestIso;
  }, [activeMarketplaceIntegrations]);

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

  const handleToggleExpand = useCallback((targetOrderId: string) => {
    setExpandedOrderId((prev) =>
      prev === targetOrderId ? null : targetOrderId,
    );
  }, []);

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

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedOrders.length === 0) return;
    const csv = serializeCsv(selectedOrders, [
      { header: tOrders("csv.orderId"), accessor: (o) => o.externalOrderId },
      {
        header: tOrders("csv.status"),
        accessor: (o) => tOrders(`status.${o.status}`),
      },
      {
        header: tOrders("csv.paymentStatus"),
        accessor: (o) => tOrders(`paymentStatus.${o.paymentStatus}`),
      },
      { header: tOrders("csv.customer"), accessor: (o) => o.customerName },
      {
        header: tOrders("csv.buyerLogin"),
        accessor: (o) =>
          o.buyerLogin ?? extractOrderOperationalSignals(o).buyerLogin ?? "",
      },
      { header: tOrders("csv.email"), accessor: (o) => o.customerEmail },
      {
        header: tOrders("csv.product"),
        accessor: (o) => o.primaryItem?.name ?? "",
      },
      {
        header: tOrders("csv.itemsCount"),
        accessor: (o) => o.itemsCount ?? "",
      },
      {
        header: tOrders("csv.totalUnits"),
        accessor: (o) => o.totalUnits ?? "",
      },
      { header: tOrders("csv.totalGross"), accessor: (o) => o.totalGross },
      { header: tOrders("csv.currency"), accessor: (o) => o.currency },
      {
        header: tOrders("csv.deliveryMethod"),
        accessor: (o) =>
          o.deliveryMethod ??
          extractOrderOperationalSignals(o).deliveryMethod ??
          o.shipment?.carrier ??
          "",
      },
      {
        header: tOrders("csv.trackingNumber"),
        accessor: (o) => o.shipment?.trackingNumber ?? "",
      },
      {
        header: tOrders("csv.createdAt"),
        accessor: (o) => o.externalCreatedAt ?? o.createdAt,
      },
    ]);
    downloadCsv("openbase-zamowienia.csv", csv);
    toast.success(
      tOrders("toasts.exportedTitle"),
      tOrders("toasts.exportedDescription", { count: selectedOrders.length }),
    );
  }, [selectedOrders, tOrders, toast]);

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
    canSyncOrders && activeMarketplaceIntegrations.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2">
        {lastMarketplaceSyncAt ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {tOrders("toolbar.lastSync", {
              timestamp: formatTimestamp(lastMarketplaceSyncAt, locale),
            })}
          </span>
        ) : null}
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

  return (
    <div className={cn("space-y-4", selectedOrders.length > 0 && "pb-20")}>
      {showHeader ? (
        <PageHeader
          title={tOrders("pageTitle")}
          description={tOrders("pageSubtitle")}
          actions={syncControl}
        />
      ) : null}

      <OrdersToolbar
        filters={filters}
        counts={tabCounts}
        integrations={integrations}
        integrationsError={integrationsQuery.error}
        actions={!showHeader ? syncControl : undefined}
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
      ) : (
        <OrdersTable
          orders={loadedOrders}
          integrationNames={integrationNames}
          rowSelection={rowSelection}
          onRowSelectionChange={onRowSelectionChange}
          hasNextPage={Boolean(ordersQuery.hasNextPage)}
          isFetchingNextPage={ordersQuery.isFetchingNextPage}
          onLoadMore={() => {
            void ordersQuery.fetchNextPage();
          }}
          expandedOrderId={expandedOrderId}
          onToggleExpand={handleToggleExpand}
          getDetailHref={getDetailHref}
          renderExpandedRow={(order) => (
            <OrderExpandedRow
              order={order}
              detailHref={getDetailHref(order)}
              onRequestStatusTransition={handleRequestSingleTransition}
            />
          )}
          onRequestStatusTransition={handleRequestSingleTransition}
        />
      )}

      <BatchStatusBar
        selectedOrders={selectedOrders}
        loadedCount={loadedOrders.length}
        isPending={isBatchPending}
        onSelectTransition={handleRequestBatchTransition}
        onClearSelection={clearSelection}
        onExportSelectedCsv={handleExportSelectedCsv}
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
