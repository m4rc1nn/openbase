"use client";

import { useState } from "react";
import {
  extractOrderOperationalSignals,
  OrderStatus,
  canTransitionOrderStatus,
  parseOrderItemBundleSnapshot,
  type OrderDetailResponse,
} from "@openbase/contracts";
import {
  FileText,
  Layers,
  MapPin,
  MessageSquare,
  Package,
  Printer,
  Truck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { CopyableId } from "@/components/openbase/copyable-id";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOrderStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { OrderSafetyBanners } from "@/components/orders/order-safety-banners";
import { openPrintablePickingSheet } from "@/lib/print-picking-list";
import { countTotalOrderUnits } from "./packing-state";

export interface PackingWorkspaceProps {
  readonly detail: OrderDetailResponse;
  readonly sourceIntegrationName?: string;
  readonly isMarkingPacked: boolean;
  readonly markPackedError: Error | null;
  readonly onMarkAsPacked: () => void;
}

export function PackingWorkspace({
  detail,
  sourceIntegrationName,
  isMarkingPacked,
  markPackedError,
  onMarkAsPacked,
}: PackingWorkspaceProps) {
  const tPacking = useTranslations("packing");
  const tOrders = useTranslations("orders");
  const tBundles = useTranslations("bundles");
  const [checkedKeys, setCheckedKeys] = useState<
    Readonly<Record<string, boolean>>
  >({});

  const toggleChecked = (key: string) => {
    setCheckedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const { order, items } = detail;
  const totalUnits = countTotalOrderUnits(items);
  const canMarkPacked = canTransitionOrderStatus(
    order.status,
    OrderStatus.PACKED,
  );
  const signals = extractOrderOperationalSignals(order);
  const deliveryMethod = order.deliveryMethod ?? signals.deliveryMethod;
  const buyerMessage = order.buyerMessage ?? signals.buyerMessage;
  const hasInvoiceRequest =
    order.hasInvoiceRequest ?? signals.hasInvoiceRequest;

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-lg">
                {order.customerName || order.externalOrderId}
              </CardTitle>
              <StatusBadge
                label={tOrders(`status.${order.status}`)}
                tone={mapOrderStatusTone(order.status)}
              />
              {sourceIntegrationName ? (
                <Badge variant="outline" className="text-xs font-normal">
                  {sourceIntegrationName}
                </Badge>
              ) : null}
              {hasInvoiceRequest ? (
                <Badge
                  variant="outline"
                  className="gap-1 border-blue-500/30 bg-blue-500/10 text-xs text-blue-700 dark:text-blue-300"
                >
                  <FileText aria-hidden="true" className="size-3" />
                  <span>{tOrders("table.invoiceBadge")}</span>
                </Badge>
              ) : null}
            </div>
            <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CopyableId value={order.externalOrderId} />
              <span className="break-all">{order.customerEmail}</span>
              {deliveryMethod ? (
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <Truck aria-hidden="true" className="size-3.5" />
                  <span>{deliveryMethod}</span>
                </span>
              ) : null}
              {order.pickupPointId ? (
                <span
                  translate="no"
                  className="inline-flex items-center gap-1 font-mono text-xs text-foreground"
                >
                  <MapPin aria-hidden="true" className="size-3" />
                  <span>{order.pickupPointId}</span>
                </span>
              ) : null}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5 tabular-nums">
              <Package aria-hidden="true" className="size-3.5" />
              <span>
                {tPacking("workspace.itemsSummary", {
                  items: items.length,
                  units: totalUnits,
                })}
              </span>
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={items.length === 0}
              onClick={() => {
                openPrintablePickingSheet({
                  title: `${tOrders("batch.pickingListTitle")} — ${order.externalOrderId}`,
                  subtitle: [
                    order.customerName,
                    deliveryMethod,
                    order.pickupPointId,
                  ]
                    .filter((part): part is string => Boolean(part))
                    .join(" · "),
                  columns: [
                    { header: tOrders("csv.product") },
                    { header: "SKU" },
                    { header: "EAN" },
                    {
                      header: tOrders("csv.totalUnits"),
                      align: "right",
                      bold: true,
                    },
                  ],
                  rows: items.flatMap((item) => {
                    const snapshot =
                      item.bundleSnapshot ??
                      parseOrderItemBundleSnapshot(item.metadata);
                    if (snapshot && snapshot.components.length > 0) {
                      return snapshot.components.map((comp) => [
                        `${item.name} — ${comp.productName || comp.name}`,
                        comp.sku,
                        comp.ean ?? "—",
                        String(comp.quantityPerSet * item.quantity),
                      ]);
                    }
                    return [
                      [
                        item.name,
                        item.sku,
                        item.ean ?? "—",
                        String(item.quantity),
                      ],
                    ];
                  }),
                });
              }}
            >
              <Printer aria-hidden="true" className="size-3.5" />
              <span>{tPacking("workspace.printPickingList")}</span>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <OrderSafetyBanners order={order} />

        {buyerMessage ? (
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-950 dark:text-amber-100"
          >
            <MessageSquare
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">
                {tOrders("detail.buyerMessageHeading")}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words">
                {buyerMessage}
              </p>
            </div>
          </div>
        ) : null}

        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {tPacking("workspace.noItems")}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {items.map((item) => {
              const isMultiUnit = item.quantity > 1;
              const bundleSnapshot =
                item.bundleSnapshot ??
                parseOrderItemBundleSnapshot(item.metadata);

              return (
                <li
                  key={item.id}
                  className={
                    bundleSnapshot
                      ? "space-y-3 rounded-lg border border-l-2 border-l-violet-500 bg-violet-500/[0.03] p-3"
                      : isMultiUnit
                        ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3"
                        : "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"
                  }
                >
                  <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <EntityThumbnail
                        src={item.imageUrl}
                        alt={item.name}
                        size="lg"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {bundleSnapshot ? (
                            <Badge
                              variant="secondary"
                              className="gap-1 border-violet-500/30 bg-violet-500/15 text-[11px] font-semibold text-violet-900 dark:text-violet-200"
                            >
                              <Layers
                                aria-hidden="true"
                                className="size-3 shrink-0"
                              />
                              <span>{tBundles("badge")}</span>
                            </Badge>
                          ) : null}
                          <span className="text-sm font-medium text-foreground">
                            {item.name}
                          </span>
                        </div>
                        <div
                          translate="no"
                          className="flex flex-wrap gap-3 font-mono text-xs text-muted-foreground"
                        >
                          <span>SKU: {item.sku}</span>
                          {item.ean ? <span>EAN: {item.ean}</span> : null}
                        </div>
                      </div>
                    </div>

                    <Badge
                      variant={isMultiUnit ? "default" : "outline"}
                      className={
                        isMultiUnit
                          ? "border-amber-600 bg-amber-500 px-2.5 py-1 font-mono text-sm font-bold text-amber-950 tabular-nums dark:bg-amber-400"
                          : "font-mono text-sm tabular-nums"
                      }
                    >
                      {tPacking("workspace.quantityBadge", {
                        quantity: item.quantity,
                      })}
                    </Badge>
                  </div>

                  {bundleSnapshot ? (
                    <div className="space-y-2 border-t border-violet-500/20 pt-2.5">
                      <p className="text-xs font-semibold text-violet-950 dark:text-violet-200">
                        {tBundles("packingChecklistHeading")}
                      </p>
                      <ul className="divide-y divide-border/70 rounded-md border bg-background">
                        {bundleSnapshot.components.map((comp) => {
                          const pickQty = comp.quantityPerSet * item.quantity;
                          const isCompMulti = pickQty > 1;
                          const rowKey = `${item.id}:${comp.variantId}`;
                          const checkKey = `${rowKey}:${pickQty}`;
                          const checked = Boolean(checkedKeys[checkKey]);
                          const displayName =
                            comp.productName && comp.name !== comp.productName
                              ? `${comp.productName} · ${comp.name}`
                              : comp.productName || comp.name;

                          return (
                            <li
                              key={rowKey}
                              className={
                                checked
                                  ? "flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-2.5 py-2 opacity-70"
                                  : isCompMulti
                                    ? "flex flex-wrap items-center justify-between gap-2 bg-amber-500/5 px-2.5 py-2"
                                    : "flex flex-wrap items-center justify-between gap-2 px-2.5 py-2"
                              }
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={() =>
                                    toggleChecked(checkKey)
                                  }
                                  aria-label={tBundles("pickComponentAria", {
                                    quantity: pickQty,
                                    name: displayName,
                                  })}
                                />
                                <EntityThumbnail
                                  src={comp.imageUrl ?? null}
                                  alt={displayName}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <div
                                    className={
                                      checked
                                        ? "truncate text-sm font-medium line-through"
                                        : "truncate text-sm font-medium text-foreground"
                                    }
                                  >
                                    {displayName}
                                  </div>
                                  <div
                                    translate="no"
                                    className="flex flex-wrap gap-2.5 font-mono text-[11px] text-muted-foreground"
                                  >
                                    <span>SKU: {comp.sku}</span>
                                    {comp.ean ? (
                                      <span>EAN: {comp.ean}</span>
                                    ) : null}
                                  </div>
                                </div>
                              </label>
                              <Badge
                                variant={isCompMulti ? "default" : "outline"}
                                className={
                                  isCompMulti
                                    ? "border-amber-600 bg-amber-500 px-2 py-0.5 font-mono text-xs font-bold text-amber-950 tabular-nums dark:bg-amber-400"
                                    : "font-mono text-xs tabular-nums"
                                }
                              >
                                {tPacking("workspace.quantityBadge", {
                                  quantity: pickQty,
                                })}
                              </Badge>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        <Separator />

        {markPackedError ? <ProblemAlert error={markPackedError} /> : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {order.status === OrderStatus.PAID ? (
            <>
              <p className="text-xs text-muted-foreground">
                {tPacking("workspace.markPackedHint")}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canMarkPacked || isMarkingPacked}
                onClick={onMarkAsPacked}
              >
                {isMarkingPacked
                  ? tPacking("workspace.markingPacked")
                  : tPacking("workspace.markPackedButton")}
              </Button>
            </>
          ) : order.status === OrderStatus.PACKED ? (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {tPacking("workspace.alreadyPackedHint")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {tPacking("workspace.alreadyDispatchedHint")}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
