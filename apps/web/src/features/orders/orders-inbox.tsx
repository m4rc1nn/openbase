"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { OrderStatus, OrderSummary } from "@openbase/contracts";
import { RefreshCw, ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTableEmptyState,
  DataTableSkeleton,
  useEntitySelection,
} from "@/components/data-table";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { isApiProblemError } from "@/lib/api/errors";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import { BatchStatusBar } from "./batch-status-bar";
import {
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

export function OrdersInbox() {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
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

  const integrations = useMemo(
    () => integrationsQuery.data?.data ?? [],
    [integrationsQuery.data],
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
      paymentStatus: null,
      integrationId: null,
      search: null,
      createdFrom: null,
      createdTo: null,
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedOrders.length === 0) return;
    const csv = serializeCsv(selectedOrders, [
      { header: "Order ID", accessor: (o) => o.externalOrderId },
      { header: "Status", accessor: (o) => o.status },
      { header: "Payment Status", accessor: (o) => o.paymentStatus },
      { header: "Customer", accessor: (o) => o.customerName },
      { header: "Email", accessor: (o) => o.customerEmail },
      { header: "Items Count", accessor: (o) => o.itemsCount ?? "" },
      { header: "Total Units", accessor: (o) => o.totalUnits ?? "" },
      { header: "Total Gross", accessor: (o) => o.totalGross },
      { header: "Currency", accessor: (o) => o.currency },
      { header: "Carrier", accessor: (o) => o.shipment?.carrier ?? "" },
      {
        header: "Tracking Number",
        accessor: (o) => o.shipment?.trackingNumber ?? "",
      },
      {
        header: "Created At",
        accessor: (o) => o.externalCreatedAt ?? o.createdAt,
      },
    ]);
    downloadCsv("openbase-orders.csv", csv);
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

  const activeError = ordersQuery.error;
  const isAuthError =
    isApiProblemError(activeError) && activeError.status === 401;
  const isForbiddenError =
    isApiProblemError(activeError) && activeError.status === 403;

  const dialogPending =
    pendingTransition?.kind === "batch" ? isBatchPending : isSinglePending;
  const dialogError =
    pendingTransition?.kind === "batch" ? batchError : singleError;

  return (
    <div className={cn("space-y-4", selectedOrders.length > 0 && "pb-20")}>
      <OrdersToolbar
        filters={filters}
        integrations={integrations}
        integrationsError={integrationsQuery.error}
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
          renderExpandedRow={(order) => (
            <OrderExpandedRow
              order={order}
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
