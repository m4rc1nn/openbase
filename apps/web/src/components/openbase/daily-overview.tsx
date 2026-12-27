"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  OrderStatus,
  OrderStatusGroup,
  ProductVariantKind,
} from "@openbase/contracts";
import {
  ArrowRight,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronRight,
  Layers,
  Link2,
  Package,
  PackageCheck,
  PackagePlus,
  ShoppingCart,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type {
  NavItem,
  NavTranslationKey,
} from "@/components/layout/navigation";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getHealthReady } from "@/lib/api/health";
import { listMarketplaceOffers } from "@/lib/api/marketplace-offers";
import { listOrders } from "@/lib/api/orders";
import { listProducts } from "@/lib/api/products";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { OperationsOverview } from "./operations-overview";

export interface DailyOverviewProps {
  readonly scopes?: readonly string[];
  readonly catalogItems: readonly NavItem[];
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

function getCatalogTileAccent(key: NavTranslationKey): {
  readonly iconBg: string;
  readonly icon: typeof Package;
} {
  switch (key) {
    case "products":
      return {
        iconBg:
          "bg-blue-500/10 text-blue-600 dark:bg-blue-400/15 dark:text-blue-300",
        icon: Package,
      };
    case "sets":
      return {
        iconBg:
          "bg-violet-500/10 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300",
        icon: Layers,
      };
    case "deliveries":
      return {
        iconBg:
          "bg-emerald-500/10 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300",
        icon: PackagePlus,
      };
    case "marketplaceOffers":
      return {
        iconBg:
          "bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300",
        icon: Link2,
      };
    default:
      return {
        iconBg: "bg-muted text-muted-foreground",
        icon: Package,
      };
  }
}

export function DailyOverview({ scopes, catalogItems }: DailyOverviewProps) {
  const tOverview = useTranslations("overview");
  const tNav = useTranslations("nav");
  const canReadOrders = hasScope(scopes, "orders:read");
  const canReadProducts = hasScope(scopes, "products:read");
  const canReadAnalytics = hasScope(scopes, "analytics:read");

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

  const healthQuery = useQuery({
    queryKey: queryKeys.health.ready(),
    queryFn: ({ signal }) => getHealthReady(signal),
    refetchInterval: 30_000,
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

  const technicalPill = healthQuery.isPending
    ? {
        label: tOverview("technicalChecking"),
        dotClass: "bg-muted-foreground/60",
        pillClass: "bg-muted text-muted-foreground",
      }
    : healthQuery.isError || healthQuery.data?.status !== "ready"
      ? {
          label:
            healthQuery.data?.status === "degraded"
              ? tOverview("status.degraded")
              : tOverview("status.unavailable"),
          dotClass:
            healthQuery.data?.status === "degraded"
              ? "bg-amber-500"
              : "bg-red-500",
          pillClass:
            healthQuery.data?.status === "degraded"
              ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
              : "bg-red-500/15 text-red-700 dark:text-red-200",
        }
      : {
          label: tOverview("allServicesOperational"),
          dotClass: "bg-emerald-500",
          pillClass:
            "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
        };

  return (
    <div className="space-y-6">
      {canReadAnalytics ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm">
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
            >
              <BarChart3 className="size-4" />
            </span>
            <span className="font-medium text-foreground">
              {tOverview("analyticsShortcutTitle")}
            </span>
          </div>
          <Link
            href="/analytics"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <span>{tOverview("openAnalytics")}</span>
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </Link>
        </div>
      ) : null}

      {(canReadOrders || canReadProducts) && (
        <section aria-labelledby="priority-heading" className="space-y-4">
          <h2 id="priority-heading" className="sr-only">
            {tOverview("workspacesHeading")}
          </h2>

          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {canReadOrders ? (
              <Card className="min-w-0 justify-between">
                <CardHeader className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                    >
                      <ShoppingCart className="size-4" />
                    </span>
                    <CardTitle className="text-base font-semibold">
                      {tOverview("readyToShip")}
                    </CardTitle>
                  </div>

                  {ordersSummaryQuery.isPending ? (
                    <Skeleton className="h-9 w-24 rounded-md" />
                  ) : (
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
                        {orderMetrics.toShipCount}
                      </span>
                      {!orderMetrics.isTruncated &&
                      orderMetrics.dueTodayCount > 0 ? (
                        <Badge
                          variant="secondary"
                          className="border border-amber-500/30 bg-amber-500/15 font-medium text-amber-800 tabular-nums dark:text-amber-200"
                        >
                          {tOverview("dueToday", {
                            count: orderMetrics.dueTodayCount,
                          })}
                        </Badge>
                      ) : null}
                    </div>
                  )}

                  <CardDescription>
                    {tOverview("readyToShipDescription")}
                  </CardDescription>
                </CardHeader>

                <CardContent>
                  <Link
                    href="/orders?statusGroup=TO_SHIP"
                    className={cn(
                      buttonVariants({ variant: "default" }),
                      "h-auto min-h-9 w-full whitespace-normal justify-center gap-2 py-2 text-center",
                    )}
                  >
                    <span>{tOverview("openOrders")}</span>
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </CardContent>
              </Card>
            ) : null}

            {canReadOrders ? (
              <Card className="min-w-0 justify-between">
                <CardHeader className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300"
                    >
                      <PackageCheck className="size-4" />
                    </span>
                    <CardTitle className="text-base font-semibold">
                      {tOverview("packingStation")}
                    </CardTitle>
                  </div>

                  {ordersSummaryQuery.isPending ? (
                    <Skeleton className="h-9 w-20 rounded-md" />
                  ) : (
                    <div className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
                      {orderMetrics.toShipCount}
                    </div>
                  )}

                  <CardDescription className="tabular-nums">
                    {ordersSummaryQuery.isPending || orderMetrics.isTruncated
                      ? tOverview("packingStationDescriptionFallback")
                      : tOverview("packingBreakdown", {
                          awaitingLabel: orderMetrics.paidCount,
                          packed: orderMetrics.packedCount,
                        })}
                  </CardDescription>
                </CardHeader>

                <CardContent>
                  <Link
                    href="/packing"
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "h-auto min-h-9 w-full whitespace-normal justify-center gap-2 bg-card py-2 text-center",
                    )}
                  >
                    <span>{tOverview("startPacking")}</span>
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </CardContent>
              </Card>
            ) : null}

            <Card className="min-w-0 justify-between sm:col-span-2 xl:col-span-1">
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
                ) : attentionItems.length === 0 ? (
                  <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-3 text-sm text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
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
                              {item.count}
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
      )}

      {catalogItems.length > 0 ? (
        <section
          aria-labelledby="catalog-section-heading"
          className="space-y-3"
        >
          <h2
            id="catalog-section-heading"
            className="text-base font-semibold tracking-tight text-foreground"
          >
            {tOverview("catalogSectionHeading")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {catalogItems.map((item) => {
              const accent = getCatalogTileAccent(item.key);
              const Icon = accent.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <Card
                    size="sm"
                    className="h-full transition-colors group-hover:bg-accent/40"
                  >
                    <CardHeader className="space-y-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-8 items-center justify-center rounded-lg",
                          accent.iconBg,
                        )}
                      >
                        <Icon className="size-4" />
                      </span>
                      <div className="space-y-0.5">
                        <CardTitle className="flex items-center justify-between text-sm font-semibold">
                          <span>{tNav(`${item.key}.label`)}</span>
                          <ArrowRight
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                          />
                        </CardTitle>
                        <CardDescription className="line-clamp-2 text-xs">
                          {tNav(`${item.key}.description`)}
                        </CardDescription>
                      </div>
                    </CardHeader>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}

      <details className="rounded-xl border bg-card px-5 py-3.5 shadow-xs">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 text-sm font-medium text-foreground">
          <span className="flex items-center gap-2">
            <ChevronRight
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <span>{tOverview("readinessHeading")}</span>
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
              technicalPill.pillClass,
            )}
          >
            <span
              aria-hidden="true"
              className={cn("size-1.5 rounded-full", technicalPill.dotClass)}
            />
            <span>{technicalPill.label}</span>
          </span>
        </summary>
        <div className="mt-4 border-t pt-4">
          <OperationsOverview />
        </div>
      </details>
    </div>
  );
}
