"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { OrderStatus, OrderStatusGroup } from "@openbase/contracts";
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronRight,
  PackageCheck,
  RefreshCw,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { listMarketplaceOffers } from "@/lib/api/marketplace-offers";
import { listOrders } from "@/lib/api/orders";
import { listProducts } from "@/lib/api/products";
import { formatNumber } from "@/lib/formatters";
import { ProductVariantKind } from "@openbase/contracts";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

export interface DailyOverviewProps {
  readonly scopes?: readonly string[];
}

function hasScope(
  scopes: readonly string[] | undefined,
  required: string,
): boolean {
  if (!scopes) {
    return false;
  }
  return scopes.includes(required);
}

function isDueTodayOrEarlier(
  dispatchDeadline: string | null | undefined,
): boolean {
  if (!dispatchDeadline) {
    return false;
  }
  const parsed = Date.parse(dispatchDeadline);
  if (Number.isNaN(parsed)) {
    return false;
  }
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return parsed <= endOfToday.getTime();
}

export function DailyOverview({ scopes }: DailyOverviewProps) {
  const tOverview = useTranslations("overview");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const canReadOrders = hasScope(scopes, "orders:read");
  const canReadProducts = hasScope(scopes, "products:read");

  const ordersSummaryQuery = useQuery({
    queryKey: [
      ...queryKeys.orders.all(),
      "overview-summary",
      OrderStatusGroup.TO_SHIP,
    ] as const,
    queryFn: ({ signal }) =>
      listOrders({ statusGroup: OrderStatusGroup.TO_SHIP, limit: 50 }, signal),
    enabled: canReadOrders,
    staleTime: 30_000,
    retry: 1,
  });

  const productsSummaryQuery = useQuery({
    queryKey: [...queryKeys.products.all(), "overview-summary"] as const,
    queryFn: ({ signal }) =>
      listProducts({ kind: ProductVariantKind.STANDARD, limit: 1 }, signal),
    enabled: canReadProducts,
    staleTime: 30_000,
    retry: 1,
  });

  const offersSummaryQuery = useQuery({
    queryKey: [
      ...queryKeys.marketplaceOffers.all(),
      "overview-summary",
    ] as const,
    queryFn: ({ signal }) => listMarketplaceOffers({ limit: 1 }, signal),
    enabled: canReadProducts,
    staleTime: 30_000,
    retry: 1,
  });

  const orderMetrics = useMemo(() => {
    const data = ordersSummaryQuery.data;
    const rows = data?.data ?? [];
    const toShipCount = data?.counts?.toShip ?? rows.length;
    const unpaidCount = data?.counts?.unpaid ?? 0;
    let paidCount = 0;
    let packedCount = 0;
    let dueTodayCount = 0;

    for (const order of rows) {
      if (order.status === OrderStatus.PAID) {
        paidCount += 1;
      } else if (order.status === OrderStatus.PACKED) {
        packedCount += 1;
      }
      if (isDueTodayOrEarlier(order.dispatchDeadline)) {
        dueTodayCount += 1;
      }
    }

    return {
      toShipCount,
      unpaidCount,
      paidCount,
      packedCount,
      dueTodayCount,
      isTruncated: rows.length < toShipCount,
    };
  }, [ordersSummaryQuery.data]);

  const nearExpiryCount =
    productsSummaryQuery.data?.summary?.nearExpiryProductsCount ?? 0;
  const belowMinStockCount =
    productsSummaryQuery.data?.summary?.belowMinStockVariantsCount ?? 0;
  const unlinkedOffersCount = offersSummaryQuery.data?.summary?.unlinked ?? 0;

  const attentionItems = useMemo(() => {
    const items: Array<{
      readonly id: string;
      readonly href: string;
      readonly count: number;
      readonly label: string;
      readonly pillClass: string;
    }> = [];

    if (canReadOrders && orderMetrics.unpaidCount > 0) {
      items.push({
        id: "unpaid-orders",
        href: "/orders?statusGroup=UNPAID",
        count: orderMetrics.unpaidCount,
        label: tOverview("unpaidOrders"),
        pillClass:
          "bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200",
      });
    }
    if (canReadProducts && unlinkedOffersCount > 0) {
      items.push({
        id: "unlinked-offers",
        href: "/marketplace-offers?linkStatus=UNLINKED",
        count: unlinkedOffersCount,
        label: tOverview("unlinkedOffers"),
        pillClass:
          "bg-blue-500/15 text-blue-700 dark:bg-blue-400/20 dark:text-blue-200",
      });
    }
    if (canReadProducts && belowMinStockCount > 0) {
      items.push({
        id: "below-min-stock",
        href: "/products?stockStatus=BELOW_MIN_ALERT",
        count: belowMinStockCount,
        label: tOverview("belowMinStockVariants"),
        pillClass:
          "bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200",
      });
    }
    if (canReadProducts && nearExpiryCount > 0) {
      items.push({
        id: "near-expiry-products",
        href: "/products?expiryStatus=NEAR_EXPIRY",
        count: nearExpiryCount,
        label: tOverview("nearExpiryProducts"),
        pillClass:
          "bg-red-500/15 text-red-700 dark:bg-red-400/20 dark:text-red-200",
      });
    }

    return items;
  }, [
    belowMinStockCount,
    canReadOrders,
    canReadProducts,
    nearExpiryCount,
    orderMetrics.unpaidCount,
    tOverview,
    unlinkedOffersCount,
  ]);

  const isAttentionLoading =
    (canReadOrders && ordersSummaryQuery.isPending) ||
    (canReadProducts &&
      (productsSummaryQuery.isPending || offersSummaryQuery.isPending));
  const attentionError =
    (canReadOrders ? ordersSummaryQuery.error : null) ??
    (canReadProducts
      ? (productsSummaryQuery.error ?? offersSummaryQuery.error)
      : null);

  const handleRetryAll = () => {
    if (canReadOrders && ordersSummaryQuery.error) {
      void ordersSummaryQuery.refetch();
    }
    if (canReadProducts && productsSummaryQuery.error) {
      void productsSummaryQuery.refetch();
    }
    if (canReadProducts && offersSummaryQuery.error) {
      void offersSummaryQuery.refetch();
    }
  };

  return (
    <section aria-labelledby="priority-heading" className="space-y-4">
      <h2 id="priority-heading" className="sr-only">
        {tOverview("workspacesHeading")}
      </h2>

      <div className="grid gap-5 lg:grid-cols-2">
        {canReadOrders ? (
          <Card className="min-w-0 justify-between">
            <CardHeader className="space-y-3">
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                >
                  <PackageCheck className="size-4" />
                </span>
                <CardTitle className="text-base font-semibold">
                  {tOverview("readyToShip")}
                </CardTitle>
              </div>

              {ordersSummaryQuery.isPending ? (
                <Skeleton className="h-9 w-24 rounded-md" />
              ) : ordersSummaryQuery.error ? (
                <ProblemAlert
                  error={ordersSummaryQuery.error}
                  operationKind="read"
                  showIcon
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void ordersSummaryQuery.refetch()}
                    >
                      <RefreshCw aria-hidden="true" className="size-3" />
                      <span>{tCommon("retry")}</span>
                    </Button>
                  }
                />
              ) : (
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
                    {formatNumber(orderMetrics.toShipCount, locale)}
                  </span>
                  {orderMetrics.dueTodayCount > 0 ? (
                    <Badge
                      variant="secondary"
                      className="border border-amber-500/30 bg-amber-500/15 font-medium text-amber-800 tabular-nums dark:text-amber-200"
                    >
                      {orderMetrics.isTruncated
                        ? tOverview("dueTodayAtLeast", {
                            count: orderMetrics.dueTodayCount,
                          })
                        : tOverview("dueToday", {
                            count: orderMetrics.dueTodayCount,
                          })}
                    </Badge>
                  ) : null}
                </div>
              )}

              <CardDescription className="tabular-nums">
                {ordersSummaryQuery.isPending ||
                ordersSummaryQuery.error ||
                orderMetrics.isTruncated
                  ? tOverview("readyToShipDescription")
                  : tOverview("packingBreakdown", {
                      awaitingLabel: orderMetrics.paidCount,
                      packed: orderMetrics.packedCount,
                    })}
              </CardDescription>
            </CardHeader>

            <CardContent className="flex flex-wrap gap-2">
              <Link
                href="/packing"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "h-auto min-h-9 w-full justify-center gap-2 py-2 text-center sm:w-auto",
                )}
              >
                <span>{tOverview("startPacking")}</span>
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
              <Link
                href="/orders?statusGroup=TO_SHIP"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "h-auto min-h-9 w-full justify-center gap-2 bg-card py-2 text-center sm:w-auto",
                )}
              >
                <span>{tOverview("openOrders")}</span>
              </Link>
            </CardContent>
          </Card>
        ) : null}

        <Card
          className={cn(
            "min-w-0 justify-between",
            !canReadOrders && "lg:col-span-2",
          )}
        >
          <CardHeader className="space-y-3">
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300"
              >
                <Bell className="size-4" />
              </span>
              <CardTitle className="text-base font-semibold">
                {tOverview("needsAttention")}
              </CardTitle>
            </div>
          </CardHeader>

          <CardContent className="flex-1">
            {isAttentionLoading ? (
              <div aria-busy="true" className="space-y-2.5">
                <Skeleton className="h-8 w-full rounded-md" />
                <Skeleton className="h-8 w-full rounded-md" />
              </div>
            ) : attentionError && attentionItems.length === 0 ? (
              <ProblemAlert
                error={attentionError}
                operationKind="read"
                showIcon
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={handleRetryAll}
                  >
                    <RefreshCw aria-hidden="true" className="size-3" />
                    <span>{tCommon("retry")}</span>
                  </Button>
                }
              />
            ) : attentionItems.length === 0 ? (
              <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-3 text-sm text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
                <span>{tOverview("allCaughtUp")}</span>
              </div>
            ) : (
              <ul className="divide-y divide-border/70">
                {attentionItems.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      className="group flex items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:text-primary"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={cn(
                            "inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums",
                            item.pillClass,
                          )}
                        >
                          {formatNumber(item.count, locale)}
                        </span>
                        <span className="min-w-0 font-medium leading-snug text-foreground group-hover:text-primary">
                          {item.label}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
