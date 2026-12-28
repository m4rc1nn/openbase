"use client";

import Link from "next/link";
import {
  extractOrderOperationalSignals,
  parseOrderItemBundleSnapshot,
  type OrderLineItemResponse,
  type OrderSummary,
} from "@openbase/contracts";
import { Layers } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney, formatPercent } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { getMarginToneClass } from "@/features/products/margin";
import { computeOrderEstimatedMargin } from "./order-margin";

export function getOrderItemCatalogHref(
  item: OrderLineItemResponse,
): string | null {
  if (item.productId && item.variantId) {
    return `/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`;
  }
  if (item.sku && item.sku.trim().length > 0) {
    return `/products?search=${encodeURIComponent(item.sku.trim())}`;
  }
  return null;
}

export interface OrderItemsTableSummary {
  readonly totalGross: string;
  readonly totalUnits: number;
  readonly deliveryCostAmount?: string | number | null;
  readonly deliveryMethod?: string | null;
}

export interface OrderPricingBreakdown {
  readonly itemsSubtotal: number;
  readonly deliveryCost: number | null;
  readonly adjustment: number | null;
  readonly inferredShipping: number | null;
  readonly totalGross: number;
}

function toCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" && value.trim().length === 0) {
    return null;
  }
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return Math.round(numeric * 100);
}

export function computeOrderPricingBreakdown(input: {
  readonly items: readonly Pick<
    OrderLineItemResponse,
    "unitPriceGross" | "quantity"
  >[];
  readonly totalGross: string;
  readonly deliveryCostAmount?: string | number | null;
}): OrderPricingBreakdown | null {
  const totalGrossCents = toCents(input.totalGross);
  if (totalGrossCents === null) {
    return null;
  }

  let itemsSubtotalCents = 0;
  for (const item of input.items) {
    const unitCents = toCents(item.unitPriceGross);
    if (unitCents !== null) {
      itemsSubtotalCents += unitCents * item.quantity;
    }
  }

  const parsedDeliveryCents = toCents(input.deliveryCostAmount);
  const deliveryCostCents =
    parsedDeliveryCents !== null && parsedDeliveryCents >= 0
      ? parsedDeliveryCents
      : null;

  if (deliveryCostCents !== null) {
    const adjustmentCents =
      totalGrossCents - (itemsSubtotalCents + deliveryCostCents);
    return {
      itemsSubtotal: itemsSubtotalCents / 100,
      deliveryCost: deliveryCostCents / 100,
      adjustment: adjustmentCents !== 0 ? adjustmentCents / 100 : null,
      inferredShipping: null,
      totalGross: totalGrossCents / 100,
    };
  }

  const diffCents = totalGrossCents - itemsSubtotalCents;
  return {
    itemsSubtotal: itemsSubtotalCents / 100,
    deliveryCost: null,
    adjustment: diffCents < 0 ? diffCents / 100 : null,
    inferredShipping: diffCents > 0 ? diffCents / 100 : null,
    totalGross: totalGrossCents / 100,
  };
}

export interface OrderItemsTableProps {
  readonly currency: string;
  readonly items: readonly OrderLineItemResponse[];
  readonly maxRows?: number;
  readonly order?: OrderSummary;
  readonly summary?: OrderItemsTableSummary;
}

function buildOrderItemsSummary(
  order: OrderSummary,
  items: readonly OrderLineItemResponse[],
): OrderItemsTableSummary {
  const totalUnits =
    order.totalUnits ?? items.reduce((sum, item) => sum + item.quantity, 0);
  const signals = extractOrderOperationalSignals(order);

  return {
    totalGross: order.totalGross,
    totalUnits,
    deliveryCostAmount: signals.deliveryCostAmount,
    deliveryMethod: signals.deliveryMethod,
  };
}

export function OrderItemsTable({
  currency,
  items,
  maxRows,
  order,
  summary,
}: OrderItemsTableProps) {
  const tOrders = useTranslations("orders");
  const tBundles = useTranslations("bundles");
  const locale = useLocale();
  const { user, features } = useAuth();
  const canViewMargin =
    features.purchaseCost && Boolean(user?.scopes.includes("analytics:read"));

  if (items.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
        {tOrders("detail.noLineItems")}
      </p>
    );
  }

  const visibleItems =
    typeof maxRows === "number" ? items.slice(0, maxRows) : items;

  const effectiveSummary =
    summary ?? (order ? buildOrderItemsSummary(order, items) : undefined);

  const breakdown =
    effectiveSummary && typeof maxRows !== "number"
      ? computeOrderPricingBreakdown({
          items,
          totalGross: effectiveSummary.totalGross,
          deliveryCostAmount: effectiveSummary.deliveryCostAmount,
        })
      : null;

  const estimatedMargin =
    canViewMargin && breakdown
      ? computeOrderEstimatedMargin(items, currency)
      : null;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader className="bg-[color-mix(in_oklab,var(--card),var(--muted)_40%)]">
          <TableRow className="bg-inherit hover:bg-inherit">
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.itemColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.skuColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.qtyColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.unitGrossColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.vatColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.lineTotalColumn")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visibleItems.map((item) => {
            const catalogHref = getOrderItemCatalogHref(item);
            const bundleSnapshot =
              item.bundleSnapshot ??
              parseOrderItemBundleSnapshot(item.metadata);
            const numericUnit = Number(item.unitPriceGross);
            const lineTotal = Number.isFinite(numericUnit)
              ? numericUnit * item.quantity
              : item.unitPriceGross;

            return (
              <TableRow key={item.id}>
                <TableCell className="max-w-72 px-2.5 py-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <EntityThumbnail
                      src={item.imageUrl}
                      alt={item.name}
                      size="sm"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {bundleSnapshot ? (
                          <Badge
                            variant="secondary"
                            className="gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] font-medium text-violet-800 dark:text-violet-200"
                          >
                            <Layers aria-hidden="true" className="size-2.5" />
                            <span>{tBundles("badge")}</span>
                          </Badge>
                        ) : null}
                        <span className="line-clamp-2 whitespace-normal break-words text-sm font-medium text-foreground">
                          {item.name}
                        </span>
                      </div>
                      {item.ean ? (
                        <div
                          translate="no"
                          className="truncate font-mono text-xs text-muted-foreground"
                        >
                          {tOrders("detail.eanLine", { ean: item.ean })}
                        </div>
                      ) : null}
                      {bundleSnapshot ? (
                        <div className="space-y-0.5 text-xs text-muted-foreground">
                          <span className="font-medium">
                            {tBundles("orderContentsLabel")}
                          </span>
                          <ul className="space-y-0.5 pl-2">
                            {bundleSnapshot.components.map((comp) => {
                              const totalQty =
                                comp.quantityPerSet * item.quantity;
                              const label =
                                comp.productName &&
                                comp.name !== comp.productName
                                  ? `${comp.productName} · ${comp.name}`
                                  : comp.productName || comp.name;
                              return (
                                <li key={comp.variantId} className="truncate">
                                  <span className="font-mono font-medium tabular-nums">
                                    {totalQty}x
                                  </span>{" "}
                                  <Link
                                    href={`/products/${encodeURIComponent(comp.productId)}?variantId=${encodeURIComponent(comp.variantId)}`}
                                    className="text-foreground underline-offset-4 hover:underline"
                                  >
                                    {label}
                                  </Link>{" "}
                                  <span
                                    translate="no"
                                    className="font-mono text-[11px]"
                                  >
                                    ({comp.sku})
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell
                  translate="no"
                  className="px-2.5 py-2 font-mono text-xs"
                >
                  {catalogHref ? (
                    <Link
                      href={catalogHref}
                      className="text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {item.sku || "—"}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-sm tabular-nums">
                  {item.quantity > 1 ? (
                    <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-900 dark:text-amber-200">
                      {item.quantity}
                    </span>
                  ) : (
                    item.quantity
                  )}
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-sm whitespace-nowrap tabular-nums">
                  <div>
                    {formatMoney(item.unitPriceGross, currency, locale)}
                  </div>
                  {canViewMargin &&
                  item.unitPurchasePriceGross !== null &&
                  item.unitPurchasePriceGross !== undefined ? (
                    <div className="text-[11px] text-muted-foreground">
                      <span>
                        {tOrders("detail.margin.itemCost", {
                          cost: formatMoney(
                            item.unitPurchasePriceGross,
                            item.unitPurchasePriceCurrency ?? currency,
                            locale,
                          ),
                        })}
                      </span>
                      {item.purchasePriceSource === "VARIANT_FALLBACK" ? (
                        <span> · {tOrders("detail.margin.fallbackLabel")}</span>
                      ) : null}
                      {item.unitPurchasePriceCurrency &&
                      item.unitPurchasePriceCurrency !== currency ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          {" "}
                          · {tOrders("detail.margin.currencyMismatch")}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                  {item.vatRate}%
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-sm font-medium whitespace-nowrap tabular-nums">
                  {formatMoney(lineTotal, currency, locale)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {breakdown && effectiveSummary ? (
        <div className="border-t bg-[color-mix(in_oklab,var(--card),var(--muted)_25%)] px-3 py-3">
          <dl className="ml-auto max-w-sm space-y-1.5 text-sm tabular-nums">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">
                {tOrders("detail.pricing.products", {
                  units: effectiveSummary.totalUnits,
                })}
              </dt>
              <dd className="text-foreground">
                {formatMoney(breakdown.itemsSubtotal, currency, locale)}
              </dd>
            </div>
            {breakdown.deliveryCost !== null ? (
              <div className="flex items-center justify-between gap-4">
                <dt className="truncate text-muted-foreground">
                  {effectiveSummary.deliveryMethod
                    ? tOrders("detail.pricing.shippingWithMethod", {
                        method: effectiveSummary.deliveryMethod,
                      })
                    : tOrders("detail.pricing.shipping")}
                </dt>
                <dd
                  className={
                    breakdown.deliveryCost === 0
                      ? "font-medium text-emerald-700 dark:text-emerald-400"
                      : "text-foreground"
                  }
                >
                  {breakdown.deliveryCost === 0
                    ? tOrders("detail.pricing.freeShipping")
                    : formatMoney(breakdown.deliveryCost, currency, locale)}
                </dd>
              </div>
            ) : breakdown.inferredShipping !== null ? (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">
                  {tOrders("detail.pricing.shippingAndFees")}
                </dt>
                <dd className="text-foreground">
                  {formatMoney(breakdown.inferredShipping, currency, locale)}
                </dd>
              </div>
            ) : null}
            {breakdown.adjustment !== null ? (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">
                  {tOrders("detail.pricing.adjustment")}
                </dt>
                <dd className="text-muted-foreground">
                  {formatMoney(breakdown.adjustment, currency, locale)}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-4 border-t pt-1.5 font-semibold text-foreground">
              <dt>{tOrders("detail.pricing.total")}</dt>
              <dd>
                {formatMoney(effectiveSummary.totalGross, currency, locale)}
              </dd>
            </div>
          </dl>
          {canViewMargin &&
          estimatedMargin &&
          estimatedMargin.status !== "UNAVAILABLE" ? (
            <div
              data-testid="order-estimated-margin"
              className="mt-3 ml-auto max-w-sm border-t pt-2.5 text-xs tabular-nums"
            >
              <div className="mb-1.5 font-medium text-foreground">
                {estimatedMargin.status === "PARTIAL"
                  ? tOrders("detail.margin.titlePartial", {
                      covered: estimatedMargin.coveredItemCount,
                      total: estimatedMargin.totalItemCount,
                    })
                  : estimatedMargin.status === "ESTIMATED"
                    ? tOrders("detail.margin.titleEstimated")
                    : tOrders("detail.margin.titleComplete")}
              </div>
              <dl className="space-y-1">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {estimatedMargin.status === "PARTIAL"
                      ? tOrders("detail.margin.coveredRevenue")
                      : tOrders("detail.margin.productsRevenue")}
                  </dt>
                  <dd className="text-foreground">
                    {formatMoney(
                      estimatedMargin.coveredRevenue,
                      currency,
                      locale,
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {tOrders("detail.margin.purchaseCost")}
                  </dt>
                  <dd className="text-foreground">
                    {formatMoney(estimatedMargin.coveredCost, currency, locale)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 font-semibold">
                  <dt className="text-muted-foreground">
                    {tOrders("detail.margin.estimatedMargin")}
                  </dt>
                  <dd
                    className={cn(
                      getMarginToneClass(
                        estimatedMargin.estimatedProfit,
                        estimatedMargin.marginPercent,
                      ),
                    )}
                  >
                    {`${estimatedMargin.estimatedProfit > 0 ? "+" : ""}${formatMoney(
                      estimatedMargin.estimatedProfit,
                      currency,
                      locale,
                    )}${
                      estimatedMargin.marginPercent !== null
                        ? ` (${formatPercent(estimatedMargin.marginPercent, locale)})`
                        : ""
                    }`}
                  </dd>
                </div>
              </dl>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {tOrders("detail.margin.disclaimer")}
              </p>
            </div>
          ) : canViewMargin &&
            estimatedMargin &&
            estimatedMargin.status === "UNAVAILABLE" ? (
            <p
              data-testid="order-estimated-margin-unavailable"
              className="mt-3 ml-auto max-w-sm border-t pt-2 text-right text-[11px] text-muted-foreground"
            >
              {estimatedMargin.hasCurrencyMismatch
                ? tOrders("detail.margin.unavailableCurrencyMismatchHint")
                : tOrders("detail.margin.unavailableHint")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
