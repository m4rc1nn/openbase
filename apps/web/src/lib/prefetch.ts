"use client";

import { useCallback, useEffect, useRef } from "react";
import type { QueryClient } from "@tanstack/react-query";
import {
  AnalyticsPeriod,
  OrderStatus,
  ProductVariantKind,
  type DeliveriesQuery,
  type MarketplaceOffersQuery,
  type OrderListQuery,
  type ProductListQuery,
} from "@openbase/contracts";
import {
  getAnalyticsOverview,
  getDelivery,
  getOrderDetail,
  getProductDetail,
  listDeliveries,
  listIntegrations,
  listIntegrationSummaries,
  listInventoryLots,
  listInventoryMovements,
  listInventoryReservations,
  listMarketplaceOffers,
  listOrders,
  listProducts,
  listUsers,
} from "@/lib/api";
import { toLocalDateBoundaryIso } from "@/lib/formatters";
import { queryKeys } from "@/lib/query-keys";

export const HOVER_PREFETCH_DELAY_MS = 100;
const DEFAULT_PREFETCH_PAGE_SIZE = 50;
const ORDERS_PREFETCH_PAGE_SIZE = 50;
const PACKING_PREFETCH_PAGE_SIZE = 50;
const DELIVERIES_PREFETCH_PAGE_SIZE = 50;
const initialCursor: string | undefined = undefined;

export function shouldSkipPrefetch(): boolean {
  if (typeof navigator === "undefined" || !("connection" in navigator)) {
    return false;
  }
  const connection: unknown = navigator.connection;
  return (
    typeof connection === "object" &&
    connection !== null &&
    "saveData" in connection &&
    connection.saveData === true
  );
}

export interface HoverIntentHandlers {
  readonly onMouseEnter: () => void;
  readonly onMouseLeave: () => void;
  readonly onFocus: () => void;
}

export function useHoverIntent(
  onIntent: (() => void) | undefined,
  delayMs = HOVER_PREFETCH_DELAY_MS,
): HoverIntentHandlers {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearPendingTimer, [clearPendingTimer]);

  const onMouseEnter = useCallback(() => {
    if (!onIntent || shouldSkipPrefetch()) {
      return;
    }
    clearPendingTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onIntent();
    }, delayMs);
  }, [clearPendingTimer, delayMs, onIntent]);

  const onMouseLeave = useCallback(() => {
    clearPendingTimer();
  }, [clearPendingTimer]);

  const onFocus = useCallback(() => {
    if (!onIntent || shouldSkipPrefetch()) {
      return;
    }
    clearPendingTimer();
    onIntent();
  }, [clearPendingTimer, onIntent]);

  return { onMouseEnter, onMouseLeave, onFocus };
}

export function prefetchOrdersList(
  queryClient: QueryClient,
  filters: OrderListQuery,
): void {
  if (shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchInfiniteQuery({
    queryKey: queryKeys.orders.list(filters),
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listOrders(
        {
          ...filters,
          ...(filters.createdFrom
            ? {
                createdFrom: toLocalDateBoundaryIso(
                  filters.createdFrom,
                  "start",
                ),
              }
            : {}),
          ...(filters.createdTo
            ? { createdTo: toLocalDateBoundaryIso(filters.createdTo, "end") }
            : {}),
          limit: filters.limit ?? ORDERS_PREFETCH_PAGE_SIZE,
          ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.pageInfo.nextCursor ?? undefined,
  });
}

export function prefetchOrderDetail(
  queryClient: QueryClient,
  orderId: string,
): void {
  if (!orderId || shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: queryKeys.orders.detail(orderId),
    queryFn: ({ signal }) => getOrderDetail(orderId, signal),
  });
}

export function prefetchProductsList(
  queryClient: QueryClient,
  filters: ProductListQuery,
): void {
  if (shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchInfiniteQuery({
    queryKey: queryKeys.products.list(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listProducts(
        {
          ...filters,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasMore
        ? (lastPage.pageInfo.nextCursor ?? undefined)
        : undefined,
  });
}

export function prefetchProductDetail(
  queryClient: QueryClient,
  productId: string,
): void {
  if (!productId || shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: queryKeys.products.detail(productId),
    queryFn: ({ signal }) => getProductDetail(productId, signal),
  });
}

export function prefetchMarketplaceOffersList(
  queryClient: QueryClient,
  filters: MarketplaceOffersQuery,
): void {
  if (shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchInfiniteQuery({
    queryKey: queryKeys.marketplaceOffers.list(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listMarketplaceOffers(
        {
          ...filters,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasMore
        ? (lastPage.pageInfo.nextCursor ?? undefined)
        : undefined,
  });
}

export function prefetchDeliveriesList(
  queryClient: QueryClient,
  filters: DeliveriesQuery,
): void {
  if (shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchInfiniteQuery({
    queryKey: queryKeys.deliveries.list(filters),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listDeliveries(
        {
          ...filters,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasMore
        ? (lastPage.pageInfo.nextCursor ?? undefined)
        : undefined,
  });
}

export function prefetchDeliveryDetail(
  queryClient: QueryClient,
  deliveryId: string,
): void {
  if (!deliveryId || shouldSkipPrefetch()) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: queryKeys.deliveries.detail(deliveryId),
    queryFn: ({ signal }) => getDelivery(deliveryId, signal),
  });
}

export function prefetchVariantStockTab(
  queryClient: QueryClient,
  variantId: string,
): void {
  if (!variantId || shouldSkipPrefetch()) {
    return;
  }
  const lotsFilter = { variantId, activeOnly: true, limit: 50 };
  void queryClient.prefetchQuery({
    queryKey: queryKeys.inventory.lots(lotsFilter),
    queryFn: ({ signal }) => listInventoryLots(lotsFilter, signal),
  });

  const reservationsFilter = {
    variantId,
    status: "ACTIVE" as const,
    limit: 20,
  };
  void queryClient.prefetchQuery({
    queryKey: queryKeys.inventory.reservations(reservationsFilter),
    queryFn: ({ signal }) =>
      listInventoryReservations(reservationsFilter, signal),
  });

  const movementsFilter = { variantId, limit: 15 };
  void queryClient.prefetchInfiniteQuery({
    queryKey: queryKeys.inventory.movements(movementsFilter),
    initialPageParam: initialCursor,
    queryFn: ({ pageParam, signal }) =>
      listInventoryMovements(
        {
          ...movementsFilter,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasMore
        ? (lastPage.pageInfo.nextCursor ?? undefined)
        : undefined,
  });
}

export function prefetchRouteData(
  queryClient: QueryClient,
  href: string,
): void {
  if (shouldSkipPrefetch()) {
    return;
  }

  switch (href) {
    case "/orders":
      prefetchOrdersList(queryClient, { limit: ORDERS_PREFETCH_PAGE_SIZE });
      void queryClient.prefetchQuery({
        queryKey: queryKeys.integrations.summaries(),
        queryFn: ({ signal }) => listIntegrationSummaries(signal),
      });
      return;
    case "/packing":
      void queryClient.prefetchInfiniteQuery({
        queryKey: queryKeys.orders.list({
          status: OrderStatus.PAID,
          limit: PACKING_PREFETCH_PAGE_SIZE,
        }),
        initialPageParam: "",
        queryFn: ({ pageParam, signal }) =>
          listOrders(
            {
              status: OrderStatus.PAID,
              limit: PACKING_PREFETCH_PAGE_SIZE,
              ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
            },
            signal,
          ),
        getNextPageParam: (lastPage) =>
          lastPage.pageInfo.nextCursor ?? undefined,
      });
      void queryClient.prefetchInfiniteQuery({
        queryKey: queryKeys.orders.list({
          status: OrderStatus.PACKED,
          limit: PACKING_PREFETCH_PAGE_SIZE,
        }),
        initialPageParam: "",
        queryFn: ({ pageParam, signal }) =>
          listOrders(
            {
              status: OrderStatus.PACKED,
              limit: PACKING_PREFETCH_PAGE_SIZE,
              ...(pageParam.length > 0 ? { cursor: pageParam } : {}),
            },
            signal,
          ),
        getNextPageParam: (lastPage) =>
          lastPage.pageInfo.nextCursor ?? undefined,
      });
      void queryClient.prefetchQuery({
        queryKey: queryKeys.integrations.summaries(),
        queryFn: ({ signal }) => listIntegrationSummaries(signal),
      });
      return;
    case "/products":
      prefetchProductsList(queryClient, {
        kind: ProductVariantKind.STANDARD,
        limit: DEFAULT_PREFETCH_PAGE_SIZE,
      });
      return;
    case "/sets":
      prefetchProductsList(queryClient, {
        kind: ProductVariantKind.BUNDLE,
        limit: DEFAULT_PREFETCH_PAGE_SIZE,
      });
      return;
    case "/deliveries":
      prefetchDeliveriesList(queryClient, {
        limit: DELIVERIES_PREFETCH_PAGE_SIZE,
      });
      return;
    case "/marketplace-offers":
      prefetchMarketplaceOffersList(queryClient, {
        limit: DEFAULT_PREFETCH_PAGE_SIZE,
      });
      return;
    case "/integrations":
      void queryClient.prefetchQuery({
        queryKey: queryKeys.integrations.list(),
        queryFn: ({ signal }) => listIntegrations(signal),
      });
      return;
    case "/settings/users":
      void queryClient.prefetchQuery({
        queryKey: queryKeys.users.list(),
        queryFn: () => listUsers(),
      });
      return;
    case "/analytics":
      void queryClient.prefetchQuery({
        queryKey: queryKeys.analytics.overview({
          period: AnalyticsPeriod.LAST_30_DAYS,
        }),
        queryFn: ({ signal }) =>
          getAnalyticsOverview(
            { period: AnalyticsPeriod.LAST_30_DAYS },
            signal,
          ),
      });
      return;
    default:
      return;
  }
}
