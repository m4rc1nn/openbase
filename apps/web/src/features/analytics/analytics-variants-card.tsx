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
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { formatMoney } from "@/lib/formatters";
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
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">{t("title")}</CardTitle>
          <CardDescription>{t("subtitle")}</CardDescription>
        </div>

        <div
          role="group"
          aria-label={t("viewToggleAria")}
          className="flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5"
        >
          <Button
            type="button"
            variant={view === "top" ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={view === "top"}
            onClick={() => setView("top")}
          >
            {t("tabs.top")} ({topVariants.length})
          </Button>
          <Button
            type="button"
            variant={view === "restock" ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={view === "restock"}
            onClick={() => setView("restock")}
          >
            {t("tabs.restock")} ({restockSoon.length})
          </Button>
          <Button
            type="button"
            variant={view === "slow" ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={view === "slow"}
            onClick={() => setView("slow")}
          >
            {t("tabs.slow")} ({slowStock.length})
          </Button>
        </div>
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
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityThumbnail
                            src={item.imageUrl}
                            alt={item.productName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <Link
                              href={`/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`}
                              className="block truncate text-sm font-medium text-foreground hover:underline"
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
                        {item.unitsSold}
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
                            {item.marginPct}%
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div>{item.totalSellable}</div>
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
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityThumbnail
                            src={item.imageUrl}
                            alt={item.productName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <Link
                              href={`/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`}
                              className="block truncate text-sm font-medium text-foreground hover:underline"
                            >
                              {item.productName} · {item.variantName}
                            </Link>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                translate="no"
                                className="font-mono text-[11px] text-muted-foreground"
                              >
                                {item.sku}
                              </span>
                              {item.isBelowMinStock ? (
                                <Badge
                                  variant="outline"
                                  className="gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-800 dark:text-amber-200"
                                >
                                  <AlertTriangle
                                    aria-hidden="true"
                                    className="size-2.5"
                                  />
                                  <span>
                                    {t("minLabel", {
                                      min: item.minStockAlert ?? 0,
                                    })}
                                  </span>
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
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
                          {item.totalSellable}
                        </div>
                        {item.plannedIncomingQuantity > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-blue-500/35 bg-blue-500/10 px-1.5 py-0 text-[10px] text-blue-700 dark:text-blue-300"
                          >
                            +{item.plannedIncomingQuantity}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.sold30d}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.daysOfStockLeft !== null
                          ? `~${item.daysOfStockLeft} d.`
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
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2.5">
                        <EntityThumbnail
                          src={item.imageUrl}
                          alt={item.productName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <Link
                            href={`/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`}
                            className="block truncate text-sm font-medium text-foreground hover:underline"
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
                      {item.totalOnHand}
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
                        ? item.nearestExpiresAt.slice(0, 10)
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
