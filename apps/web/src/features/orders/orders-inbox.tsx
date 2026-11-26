"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { RowSelectionState } from "@tanstack/react-table";
import type { OrderStatus, OrderSummary } from "@openbase/contracts";
import { AlertCircle, RefreshCw, ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/openbase/empty-state";
import { isApiProblemError } from "@/lib/api/errors";
import { BatchStatusBar } from "./batch-status-bar";
import {
  buildOrdersUrl,
  hasActiveOrderFilters,
  parseOrdersSearchParams,
  serializeOrderFiltersKey,
  type OrdersUrlPatch,
} from "./filters";
import { OrderDetailSheet } from "./order-detail-sheet";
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
  const router = useRouter();
  const pathname = usePathname() ?? "/orders";
  const searchParams = useSearchParams();

  const { filters, orderId } = useMemo(
    () => parseOrdersSearchParams(searchParams),
    [searchParams],
  );
  const filtersKey = useMemo(
    () => serializeOrderFiltersKey(filters),
    [filters],
  );

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  const [pendingTransition, setPendingTransition] =
    useState<PendingTransition | null>(null);

  if (filtersKey !== prevFiltersKey) {
    setPrevFiltersKey(filtersKey);
    if (Object.keys(rowSelection).length > 0) {
      setRowSelection({});
    }
  }

  const ordersQuery = useOrdersInfiniteQuery(filters);
  const integrationsQuery = useIntegrationsFilterQuery();
  const singleMutation = useUpdateOrderStatusMutation();
  const batchMutation = useBatchUpdateOrderStatusMutation();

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
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleOpenOrder = useCallback(
    (targetOrderId: string) => {
      const nextUrl = buildOrdersUrl(pathname, searchParams, {
        orderId: targetOrderId,
      });
      router.push(nextUrl, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const handleCloseOrder = useCallback(() => {
    const nextUrl = buildOrdersUrl(pathname, searchParams, {
      orderId: null,
    });
    router.replace(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleRequestSingleTransition = useCallback(
    (order: OrderSummary, targetStatus: OrderStatus) => {
      singleMutation.reset();
      batchMutation.reset();
      setPendingTransition({ kind: "single", order, targetStatus });
    },
    [batchMutation, singleMutation],
  );

  const handleRequestBatchTransition = useCallback(
    (targetStatus: OrderStatus) => {
      singleMutation.reset();
      batchMutation.reset();
      setPendingTransition({
        kind: "batch",
        orders: selectedOrders,
        targetStatus,
      });
    },
    [batchMutation, selectedOrders, singleMutation],
  );

  const handleConfirmTransition = useCallback(
    (reason?: string) => {
      if (!pendingTransition) {
        return;
      }

      if (pendingTransition.kind === "single") {
        singleMutation.mutate(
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

      batchMutation.mutate(
        {
          orderIds: pendingTransition.orders.map((order) => order.id),
          status: pendingTransition.targetStatus,
          ...(reason ? { reason } : {}),
        },
        {
          onSuccess: () => {
            setPendingTransition(null);
            setRowSelection({});
          },
        },
      );
    },
    [batchMutation, pendingTransition, singleMutation],
  );

  const activeError = ordersQuery.error;
  const isAuthError =
    isApiProblemError(activeError) && activeError.status === 401;
  const isForbiddenError =
    isApiProblemError(activeError) && activeError.status === 403;

  const dialogPending =
    pendingTransition?.kind === "batch"
      ? batchMutation.isPending
      : singleMutation.isPending;
  const dialogError =
    pendingTransition?.kind === "batch"
      ? batchMutation.error
      : singleMutation.error;

  return (
    <div className="space-y-4">
      <OrdersToolbar
        filters={filters}
        integrations={integrations}
        integrationsError={integrationsQuery.error}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
      />

      {ordersQuery.isPending ? (
        <div aria-busy="true" className="space-y-2">
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
        </div>
      ) : activeError ? (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
        >
          <div className="flex items-start gap-2.5 text-destructive">
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <div className="space-y-1">
              <p className="font-medium">
                {isAuthError
                  ? tOrders("errors.authRequiredTitle")
                  : isForbiddenError
                    ? tOrders("errors.forbiddenTitle")
                    : isApiProblemError(activeError)
                      ? activeError.title
                      : tOrders("errors.loadFailedTitle")}
              </p>
              <p className="text-xs">
                {isApiProblemError(activeError)
                  ? (activeError.detail ?? activeError.message)
                  : activeError.message}
              </p>
              {isAuthError ? (
                <p className="text-xs text-muted-foreground">
                  {tOrders("errors.devKeyHint")}
                </p>
              ) : null}
              {isApiProblemError(activeError) && activeError.correlationId ? (
                <p className="font-mono text-xs opacity-80">
                  {tCommon("correlationId", { id: activeError.correlationId })}
                </p>
              ) : null}
            </div>
          </div>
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
        </div>
      ) : loadedOrders.length === 0 ? (
        <EmptyState
          icon={<ShoppingCart className="size-5" />}
          title={
            hasActiveOrderFilters(filters)
              ? tOrders("empty.filteredTitle")
              : tOrders("empty.initialTitle")
          }
          description={
            hasActiveOrderFilters(filters)
              ? tOrders("empty.filteredDescription")
              : tOrders("empty.initialDescription")
          }
          action={
            hasActiveOrderFilters(filters) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearFilters}
              >
                {tOrders("toolbar.clearFilters")}
              </Button>
            ) : null
          }
        />
      ) : (
        <OrdersTable
          orders={loadedOrders}
          integrationNames={integrationNames}
          rowSelection={rowSelection}
          onRowSelectionChange={setRowSelection}
          hasNextPage={Boolean(ordersQuery.hasNextPage)}
          isFetchingNextPage={ordersQuery.isFetchingNextPage}
          onLoadMore={() => {
            void ordersQuery.fetchNextPage();
          }}
          onOpenOrder={handleOpenOrder}
          onRequestStatusTransition={handleRequestSingleTransition}
        />
      )}

      <BatchStatusBar
        selectedOrders={selectedOrders}
        isPending={batchMutation.isPending}
        onSelectTransition={handleRequestBatchTransition}
        onClearSelection={() => setRowSelection({})}
      />

      <OrderDetailSheet
        orderId={orderId}
        onClose={handleCloseOrder}
        onRequestStatusTransition={handleRequestSingleTransition}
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
        isPending={dialogPending}
        error={dialogError}
        onConfirm={handleConfirmTransition}
      />
    </div>
  );
}
