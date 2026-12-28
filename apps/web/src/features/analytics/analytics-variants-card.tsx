"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  AnalyticsRestockVariant,
  AnalyticsSlowStockVariant,
  AnalyticsTopVariant,
} from "@openbase/contracts";
import { AlertTriangle, PackagePlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatLocalDate,
  formatMoney,
  formatNumber,
  formatPercent,
} from "@/lib/formatters";
import { cn } from "@/lib/utils";

type VariantViewMode = "top" | "restock" | "slow";

export interface AnalyticsVariantsCardProps {
  readonly topVariants: readonly AnalyticsTopVariant[];
  readonly restockSoon: readonly AnalyticsRestockVariant[];
  readonly slowStock: readonly AnalyticsSlowStockVariant[];
  readonly currency: string;
}

export function AnalyticsVariantsCard({
  topVariants,
  restockSoon,
  slowStock,
  currency,
}: AnalyticsVariantsCardProps) {
  const t = useTranslations("analytics.variants");
  const locale = useLocale();
  const [view, setView] = useState<VariantViewMode>("top");

  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="flex min-w-0 flex-col gap-3 pb-0">
        <div className="min-w-0">
          <CardTitle className="text-base">{t("title")}</CardTitle>
          <CardDescription className="break-words">
            {t("subtitle")}
          </CardDescription>
        </div>

        <UnderlineTabBar
          className="min-w-0"
          ariaLabel={t("viewToggleAria")}
          items={[
            {
              id: "top",
              label: t("tabs.top"),
              count: topVariants.length,
              active: view === "top",
              onSelect: () => setView("top"),
            },
            {
              id: "restock",
              label: t("tabs.restock"),
              count: restockSoon.length,
              tone: restockSoon.length > 0 ? "warning" : "default",
              active: view === "restock",
              onSelect: () => setView("restock"),
            },
            {
              id: "slow",
              label: t("tabs.slow"),
              count: slowStock.length,
              active: view === "slow",
              onSelect: () => setView("slow"),
            },
          ]}
        />
      </CardHeader>

      <CardContent className="p-0">
        {view === "top" ? (
          topVariants.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{t("emptyTop")}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("columns.variant")}</TableHead>
                    <TableHead className="text-right">
                      {t("columns.sold")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("columns.revenue")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("columns.profit")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("columns.stock")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {topVariants.map((item) => (
                    <TableRow key={item.variantId}>
                      <TableCell className="max-w-72 whitespace-normal sm:max-w-96">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityThumbnail
                            src={item.imageUrl}
                            alt={item.productName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <Link
                              href={`/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`}
                              className="line-clamp-2 text-sm font-medium text-foreground hover:underline"
                            >
                              {item.productName} · {item.variantName}
                            </Link>
                            <span
                              translate="no"
                              className="font-mono text-[11px] text-muted-foreground"
                            >
                              {item.sku}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatNumber(item.unitsSold, locale)}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatMoney(item.grossRevenue, currency, locale)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div>
                          {formatMoney(
                            item.estimatedGrossProfit,
                            currency,
                            locale,
                          )}
                        </div>
                        {item.marginPct !== null ? (
                          <div className="text-[11px] text-muted-foreground">
                            {formatPercent(item.marginPct, locale)}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div>{formatNumber(item.totalSellable, locale)}</div>
                        {item.plannedIncomingQuantity > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-blue-500/35 bg-blue-500/10 px-1.5 py-0 text-[10px] text-blue-700 dark:text-blue-300"
                          >
                            +{item.plannedIncomingQuantity}
                          </Badge>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )
        ) : view === "restock" ? (
          restockSoon.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {t("emptyRestock")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("columns.variant")}</TableHead>
                    <TableHead className="text-right">
                      {t("columns.stock")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("columns.sold30d")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("columns.daysLeft")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("columns.action")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {restockSoon.map((item) => (
                    <TableRow key={item.variantId}>
                      <TableCell className="max-w-72 whitespace-normal sm:max-w-96">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityThumbnail
                            src={item.imageUrl}
                            alt={item.productName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <Link
                              href={`/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`}
                              className="line-clamp-2 text-sm font-medium text-foreground hover:underline"
                            >
                              {item.productName} · {item.variantName}
                            </Link>
                            <span
                              translate="no"
                              className="font-mono text-[11px] text-muted-foreground"
                            >
                              {item.sku}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div className="flex flex-col items-end gap-0.5">
                          <div
                            className={cn(
                              "font-semibold",
                              item.totalSellable <= 0
                                ? "text-destructive"
                                : item.isBelowMinStock
                                  ? "text-amber-700 dark:text-amber-300"
                                  : "text-foreground",
                            )}
                          >
                            {formatNumber(item.totalSellable, locale)}
                          </div>
                          {item.isBelowMinStock ? (
                            <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium whitespace-nowrap text-amber-700 dark:text-amber-300">
                              <AlertTriangle
                                aria-hidden="true"
                                className="size-3 shrink-0"
                              />
                              <span>
                                {t("minLabel", {
                                  min: item.minStockAlert ?? 0,
                                })}
                              </span>
                            </div>
                          ) : null}
                          {item.plannedIncomingQuantity > 0 ? (
                            <Badge
                              variant="outline"
                              className="border-blue-500/35 bg-blue-500/10 px-1.5 py-0 text-[10px] text-blue-700 dark:text-blue-300"
                            >
                              +
                              {formatNumber(
                                item.plannedIncomingQuantity,
                                locale,
                              )}
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatNumber(item.sold30d, locale)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.daysOfStockLeft !== null
                          ? t("daysLeftApprox", { days: item.daysOfStockLeft })
                          : "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link
                          href={`/deliveries/new?variantIds=${encodeURIComponent(item.variantId)}`}
                          className={buttonVariants({
                            variant: "outline",
                            size: "xs",
                          })}
                        >
                          <PackagePlus
                            aria-hidden="true"
                            className="size-3.5"
                          />
                          <span>{t("planDelivery")}</span>
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )
        ) : slowStock.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">{t("emptySlow")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.variant")}</TableHead>
                  <TableHead className="text-right">
                    {t("columns.onHand")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.stockValue")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("columns.expiry")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {slowStock.map((item) => (
                  <TableRow key={item.variantId}>
                    <TableCell className="max-w-72 whitespace-normal sm:max-w-96">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <EntityThumbnail
                          src={item.imageUrl}
                          alt={item.productName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <Link
                            href={`/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`}
                            className="line-clamp-2 text-sm font-medium text-foreground hover:underline"
                          >
                            {item.productName} · {item.variantName}
                          </Link>
                          <span
                            translate="no"
                            className="font-mono text-[11px] text-muted-foreground"
                          >
                            {item.sku}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(item.totalOnHand, locale)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.stockCostValue !== null ? (
                        formatMoney(item.stockCostValue, currency, locale)
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                      {item.nearestExpiresAt
                        ? formatLocalDate(item.nearestExpiresAt, locale)
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
