"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  extractOrderOperationalSignals,
  parseOrderCompensationFailure,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type Address,
  type OrderSummary,
} from "@openbase/contracts";
import { OrderStatus } from "@openbase/contracts";
import {
  ArrowUpRight,
  Clock,
  FileText,
  MapPin,
  MessageSquare,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapPaymentStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { getMarginToneClass } from "@/features/products/margin";
import { formatMoney, formatNumber, formatTimestamp } from "@/lib/formatters";
import { prefetchOrderDetail, useHoverIntent } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { computeOrderPricingBreakdown } from "./order-items-table";
import { OrderRowActions } from "./order-row-actions";
import { shouldShowPaymentStatusBadge } from "./order-status-badges";

function formatAddressLine(address: Address): string | null {
  const streetPart = [
    address.street.trim(),
    [address.buildingNumber.trim(), address.apartmentNumber?.trim()]
      .filter((part): part is string => Boolean(part))
      .join("/"),
  ]
    .filter((part) => part.length > 0)
    .join(" ");
  const cityPart = [address.postalCode.trim(), address.city.trim()]
    .filter((part) => part.length > 0)
    .join(" ");
  const full = [streetPart, cityPart]
    .filter((part) => part.length > 0)
    .join(", ");
  return full.length > 0 ? full : null;
}

export interface OrderBlockCardProps {
  readonly order: OrderSummary;
  readonly integrationName?: string;
  readonly isSelected: boolean;
  readonly onToggleSelect: (checked: boolean) => void;
  readonly detailHref?: string;
  readonly onRequestStatusTransition?: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderBlockCard({
  order,
  integrationName,
  isSelected,
  onToggleSelect,
  detailHref,
  onRequestStatusTransition,
}: OrderBlockCardProps) {
  const t = useTranslations("orders");
  const locale = useLocale();
  const { user, features } = useAuth();
  const canViewMargin =
    features.purchaseCost && Boolean(user?.scopes.includes("analytics:read"));
  const router = useRouter();
  const queryClient = useQueryClient();

  const signals = extractOrderOperationalSignals(order);
  const buyerLogin = order.buyerLogin ?? signals.buyerLogin;
  const hasInvoice = order.hasInvoiceRequest ?? signals.hasInvoiceRequest;
  const hasMessage = order.hasBuyerMessage ?? signals.hasBuyerMessage;
  const buyerMessage = order.buyerMessage ?? signals.buyerMessage;
  const deliveryMethod = order.deliveryMethod ?? signals.deliveryMethod;
  const dispatchDeadline = order.dispatchDeadline ?? signals.dispatchDeadline;
  const showDeadline =
    Boolean(dispatchDeadline) &&
    (order.status === OrderStatus.NEW ||
      order.status === OrderStatus.PAID ||
      order.status === OrderStatus.PACKED);
  const [renderedAtMs, setRenderedAtMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => {
      setRenderedAtMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);
  const isOverdue =
    showDeadline &&
    dispatchDeadline !== null &&
    Date.parse(dispatchDeadline) < renderedAtMs;
  const conflict = parseOrderMarketplaceConflict(order.metadata);
  const compensationFailure = parseOrderCompensationFailure(order.metadata);
  const cod = resolveCodAmountDue(order);
  const shipment = order.shipment;

  const items =
    order.itemsPreview && order.itemsPreview.length > 0
      ? order.itemsPreview
      : order.primaryItem
        ? [order.primaryItem]
        : [];
  const totalUnits =
    order.totalUnits ?? items.reduce((sum, item) => sum + item.quantity, 0);

  const pricedItems = items.filter(
    (item): item is typeof item & { readonly unitPriceGross: string } =>
      typeof item.unitPriceGross === "string",
  );
  const breakdown =
    items.length > 0 &&
    items.length === (order.itemsCount ?? items.length) &&
    pricedItems.length === items.length
      ? computeOrderPricingBreakdown({
          items: pricedItems,
          totalGross: order.totalGross,
          deliveryCostAmount: signals.deliveryCostAmount,
        })
      : null;

  const addressLine = formatAddressLine(order.deliveryAddress);
  const buyerHandle = buyerLogin ? `@${buyerLogin}` : order.customerEmail;
  const customerPhone = order.customerPhone?.trim() || null;
  const resolvedDetailHref =
    detailHref ?? `/orders/${encodeURIComponent(order.id)}`;
  const detailHoverHandlers = useHoverIntent(() => {
    router.prefetch(resolvedDetailHref);
    prefetchOrderDetail(queryClient, order.id);
  });

  return (
    <article
      className={cn(
        "overflow-hidden rounded-xl border bg-card shadow-xs transition-colors",
        isSelected
          ? "border-primary/70 ring-1 ring-primary/25"
          : "border-border",
      )}
    >
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-muted/25 px-5 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <Checkbox
            checked={isSelected}
            onCheckedChange={(checked) => onToggleSelect(checked === true)}
            aria-label={t("table.selectOrder", {
              externalOrderId: order.externalOrderId,
            })}
          />
          <span className="text-base font-semibold text-foreground">
            {order.customerName}
          </span>
          {buyerHandle ? (
            <span className="text-xs text-muted-foreground">{buyerHandle}</span>
          ) : null}
          {integrationName ? (
            <Badge variant="secondary" className="px-2 py-0 text-xs">
              {integrationName}
            </Badge>
          ) : null}
          <StatusBadge
            label={t(`status.${order.status}`)}
            tone={mapOrderStatusTone(order.status)}
          />
          {showDeadline && dispatchDeadline ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs tabular-nums",
                isOverdue
                  ? "bg-red-500/10 font-semibold text-red-700 dark:text-red-300"
                  : "bg-amber-500/10 font-medium text-amber-800 dark:text-amber-300",
              )}
            >
              <Clock aria-hidden="true" className="size-3 shrink-0" />
              <span>
                {t("table.dispatchBy", {
                  timestamp: formatTimestamp(dispatchDeadline, locale),
                })}
              </span>
            </span>
          ) : null}
          {cod.isCod && cod.status === "RESOLVED" ? (
            <StatusBadge
              label={t("table.codAmountBadge", {
                amount: formatMoney(cod.amount, cod.currency, locale),
              })}
              tone="warning"
              showDot={false}
              className="px-1.5 py-0 text-xs font-semibold"
            />
          ) : cod.isCod && cod.status === "BLOCKED" ? (
            <StatusBadge
              label={t("table.codBlockedBadge")}
              tone="danger"
              showDot={false}
              className="px-1.5 py-0 text-xs font-semibold"
            />
          ) : shouldShowPaymentStatusBadge(
              order.status,
              order.paymentStatus,
            ) ? (
            <StatusBadge
              label={t(`paymentStatus.${order.paymentStatus}`)}
              tone={mapPaymentStatusTone(order.paymentStatus)}
              showDot={false}
              className="px-1.5 py-0 text-xs"
            />
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onRequestStatusTransition ? (
            <OrderRowActions
              order={order}
              detailHref={resolvedDetailHref}
              onRequestStatusTransition={onRequestStatusTransition}
            />
          ) : (
            <Link
              href={resolvedDetailHref}
              onMouseEnter={detailHoverHandlers.onMouseEnter}
              onMouseLeave={detailHoverHandlers.onMouseLeave}
              onFocus={detailHoverHandlers.onFocus}
              aria-label={t("table.openDetailsAria", {
                externalOrderId: order.externalOrderId,
              })}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "h-9 gap-1.5 px-3.5 focus-visible:ring-1",
              )}
            >
              <span>{t("table.detailsShort")}</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          )}
        </div>
      </div>

      {/* 3-column body */}
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-12">
        {/* Column 1: Items & Offer Prices */}
        <div className="min-w-0 space-y-2.5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {t("blocks.itemsHeading")}
            </span>
            {totalUnits > 0 ? (
              <Badge
                variant="secondary"
                className={cn(
                  "px-1.5 py-0 text-xs tabular-nums",
                  totalUnits > 1 &&
                    "border border-amber-500/40 bg-amber-500/15 font-semibold text-amber-900 dark:text-amber-200",
                )}
              >
                {totalUnits > 1
                  ? t("table.unitsHighlight", { units: totalUnits })
                  : t("table.unitsShort", { units: totalUnits })}
              </Badge>
            ) : null}
          </div>

          {items.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("blocks.noItems")}
            </p>
          ) : (
            <ul className="space-y-2">
              {items.map((item, idx) => {
                const numericUnit =
                  item.unitPriceGross !== undefined
                    ? Number(item.unitPriceGross)
                    : Number.NaN;
                const lineTotal = Number.isFinite(numericUnit)
                  ? numericUnit * item.quantity
                  : item.unitPriceGross;

                return (
                  <li
                    key={`${item.sku}-${idx}`}
                    className="flex items-start gap-2.5"
                  >
                    <EntityThumbnail
                      src={item.imageUrl}
                      alt={item.name}
                      size="sm"
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm leading-snug font-medium break-words text-foreground">
                        {item.name}
                      </div>
                      {item.sku ? (
                        <div
                          translate="no"
                          className="truncate font-mono text-xs text-muted-foreground"
                        >
                          {item.sku}
                        </div>
                      ) : null}
                    </div>
                    <Badge
                      variant={item.quantity > 1 ? "secondary" : "outline"}
                      className={cn(
                        "mt-0.5 shrink-0 px-2 py-0.5 text-xs tabular-nums",
                        item.quantity > 1 &&
                          "border border-amber-500/40 bg-amber-500/15 font-semibold text-amber-900 dark:text-amber-200",
                      )}
                    >
                      {t("blocks.quantityShort", { qty: item.quantity })}
                    </Badge>
                    {lineTotal !== undefined &&
                    item.unitPriceGross !== undefined ? (
                      <div className="mt-0.5 shrink-0 text-right tabular-nums">
                        <div className="text-sm font-medium whitespace-nowrap text-foreground">
                          {formatMoney(lineTotal, order.currency, locale)}
                        </div>
                        {item.quantity > 1 ? (
                          <div className="text-xs whitespace-nowrap text-muted-foreground">
                            {formatMoney(
                              item.unitPriceGross,
                              order.currency,
                              locale,
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="border-t border-border/70 pt-2.5">
            {breakdown ? (
              <dl className="space-y-1 text-xs tabular-nums">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {t("detail.pricing.products", { units: totalUnits })}
                  </dt>
                  <dd className="text-foreground">
                    {formatMoney(
                      breakdown.itemsSubtotal,
                      order.currency,
                      locale,
                    )}
                  </dd>
                </div>
                {breakdown.deliveryCost !== null ? (
                  <div className="flex items-center justify-between gap-4">
                    <dt className="truncate text-muted-foreground">
                      {deliveryMethod
                        ? t("detail.pricing.shippingWithMethod", {
                            method: deliveryMethod,
                          })
                        : t("detail.pricing.shipping")}
                    </dt>
                    <dd
                      className={
                        breakdown.deliveryCost === 0
                          ? "font-medium text-emerald-700 dark:text-emerald-400"
                          : "text-foreground"
                      }
                    >
                      {breakdown.deliveryCost === 0
                        ? t("detail.pricing.freeShipping")
                        : formatMoney(
                            breakdown.deliveryCost,
                            order.currency,
                            locale,
                          )}
                    </dd>
                  </div>
                ) : breakdown.inferredShipping !== null ? (
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-muted-foreground">
                      {t("detail.pricing.shippingAndFees")}
                    </dt>
                    <dd className="text-foreground">
                      {formatMoney(
                        breakdown.inferredShipping,
                        order.currency,
                        locale,
                      )}
                    </dd>
                  </div>
                ) : null}
                {breakdown.adjustment !== null ? (
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-muted-foreground">
                      {t("detail.pricing.adjustment")}
                    </dt>
                    <dd className="text-muted-foreground">
                      {formatMoney(
                        breakdown.adjustment,
                        order.currency,
                        locale,
                      )}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5 text-sm font-semibold text-foreground">
                  <dt>{t("detail.pricing.total")}</dt>
                  <dd>
                    {formatMoney(order.totalGross, order.currency, locale)}
                  </dd>
                </div>
              </dl>
            ) : (
              <div className="flex items-center justify-between gap-4 text-sm font-semibold text-foreground tabular-nums">
                <span>{t("detail.pricing.total")}</span>
                <span>
                  {formatMoney(order.totalGross, order.currency, locale)}
                </span>
              </div>
            )}
            {canViewMargin &&
            order.estimatedMargin &&
            order.estimatedMargin.status !== "UNAVAILABLE" ? (
              <div
                title={t("detail.margin.disclaimer")}
                className={cn(
                  "mt-1 text-right text-[11px] font-medium tabular-nums",
                  getMarginToneClass(
                    order.estimatedMargin.estimatedProfit,
                    order.estimatedMargin.marginPercent,
                  ),
                )}
              >
                {(() => {
                  const m = order.estimatedMargin;
                  const amountStr = `${m.estimatedProfit > 0 ? "+" : ""}${formatMoney(
                    m.estimatedProfit,
                    order.currency,
                    locale,
                  )}`;
                  const label =
                    m.estimatedProfit < 0
                      ? m.marginPercent !== null
                        ? t("table.marginLoss", {
                            amount: amountStr,
                            percent: formatNumber(m.marginPercent, locale, {
                              maximumFractionDigits: 0,
                            }),
                          })
                        : t("table.marginLossNoPct", { amount: amountStr })
                      : m.marginPercent !== null
                        ? t("table.marginPositive", {
                            amount: amountStr,
                            percent: formatNumber(m.marginPercent, locale, {
                              maximumFractionDigits: 0,
                            }),
                          })
                        : t("table.marginPositiveNoPct", { amount: amountStr });
                  return (
                    <>
                      <span>{label}</span>
                      {m.status === "PARTIAL" ? (
                        <span className="ml-1 font-normal text-muted-foreground">
                          {t("table.marginPartialSuffix", {
                            covered: m.coveredItemCount,
                            total: m.totalItemCount,
                          })}
                        </span>
                      ) : null}
                    </>
                  );
                })()}
              </div>
            ) : null}
          </div>
        </div>

        {/* Column 2: Address & Alerts */}
        <div className="min-w-0 space-y-2 lg:col-span-4 lg:border-l lg:border-border/70 lg:pl-4">
          <div className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            {t("blocks.addressNotesHeading")}
          </div>
          {addressLine || customerPhone ? (
            <div className="space-y-0.5">
              {addressLine ? (
                <div className="text-sm break-words text-foreground">
                  {addressLine}
                </div>
              ) : null}
              {customerPhone ? (
                <div className="text-xs text-muted-foreground tabular-nums">
                  {customerPhone}
                </div>
              ) : null}
            </div>
          ) : null}

          {hasInvoice || conflict || compensationFailure ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {hasInvoice ? (
                <Badge
                  variant="outline"
                  className="gap-1 border-blue-500/30 bg-blue-500/10 px-1.5 py-0 text-xs font-medium text-blue-700 dark:text-blue-300"
                >
                  <FileText aria-hidden="true" className="size-3" />
                  <span>{t("table.invoiceBadge")}</span>
                </Badge>
              ) : null}
              {conflict ? (
                <StatusBadge
                  label={t("table.conflictBadge")}
                  tone="danger"
                  showDot={false}
                  className="px-1.5 py-0 text-xs font-semibold"
                />
              ) : null}
              {compensationFailure ? (
                <StatusBadge
                  label={t("table.compensationBadge")}
                  tone="danger"
                  showDot={false}
                  className="px-1.5 py-0 text-xs font-semibold"
                />
              ) : null}
            </div>
          ) : null}

          {hasMessage && buyerMessage ? (
            <div
              role="note"
              className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-950 dark:text-amber-100"
            >
              <MessageSquare
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300"
              />
              <div className="min-w-0 break-words">
                <span className="font-semibold">
                  {t("detail.buyerMessageHeading")}:{" "}
                </span>
                <span>{buyerMessage}</span>
              </div>
            </div>
          ) : null}
        </div>

        {/* Column 3: Delivery */}
        <div className="min-w-0 space-y-2 lg:col-span-3 lg:border-l lg:border-border/70 lg:pl-4">
          <div className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            {t("blocks.deliveryHeading")}
          </div>
          <div className="space-y-1.5">
            <div className="text-sm break-words text-foreground">
              {deliveryMethod ??
                shipment?.carrier ??
                t("table.noDeliveryMethod")}
            </div>
            {order.pickupPointId ? (
              <div className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
                <MapPin aria-hidden="true" className="size-3 shrink-0" />
                <span translate="no">{order.pickupPointId}</span>
              </div>
            ) : null}
            {shipment ? (
              <div>
                <StatusBadge
                  label={
                    shipment.status === "CREATED" && shipment.hasLabel
                      ? t("table.labelReadyBadge")
                      : isKnownShipmentStatus(shipment.status)
                        ? t(`detail.shipmentStatus.${shipment.status}`)
                        : shipment.status
                  }
                  tone={mapShipmentStatusTone(shipment.status)}
                  showDot={false}
                  className="px-1.5 py-0 text-xs"
                />
              </div>
            ) : null}
            {shipment?.trackingNumber ? (
              <div
                translate="no"
                className="font-mono text-xs break-all text-muted-foreground"
              >
                {shipment.trackingNumber}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
