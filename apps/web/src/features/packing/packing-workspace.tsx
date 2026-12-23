"use client";

import { useState, type ReactNode } from "react";
import {
  extractOrderOperationalSignals,
  type IntegrationProviderDto,
  OrderStatus,
  canTransitionOrderStatus,
  type OrderDetailResponse,
} from "@openbase/contracts";
import {
  FileText,
  Layers,
  MapPin,
  MessageSquare,
  ScanBarcode,
  Check,
  Minus,
  Plus,
  Package,
  Printer,
  Truck,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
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
import { Input } from "@/components/ui/input";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { OrderSafetyBanners } from "@/components/orders/order-safety-banners";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
} from "./sound-feedback";
import {
  buildPickGroups,
  requiresReview,
  countTotalOrderUnits,
} from "./packing-state";

export interface PackingWorkspaceProps {
  readonly renderDispatch?: (ready: boolean) => ReactNode;
  readonly soundEnabled?: boolean;
  readonly detail: OrderDetailResponse;
  readonly sourceIntegrationName?: string;
  readonly sourceIntegrationProvider?: IntegrationProviderDto;
  readonly isMarkingPacked: boolean;
  readonly markPackedError: Error | null;
  readonly onMarkAsPacked: () => void;
}

export function PackingWorkspace({
  detail,
  renderDispatch,
  soundEnabled = false,
  sourceIntegrationName,
  sourceIntegrationProvider,
  isMarkingPacked,
  markPackedError,
  onMarkAsPacked,
}: PackingWorkspaceProps) {
  const tPacking = useTranslations("packing");
  const tOrders = useTranslations("orders");
  const tBundles = useTranslations("bundles");
  const tIntegrationProviders = useTranslations("integrations.form.providers");
  const locale = useLocale();
  const sourceProviderLabel =
    sourceIntegrationProvider === "ALLEGRO"
      ? tIntegrationProviders("ALLEGRO")
      : sourceIntegrationProvider === "ALLEGRO_WZA"
        ? tIntegrationProviders("ALLEGRO_WZA")
        : sourceIntegrationProvider === "INPOST"
          ? tIntegrationProviders("INPOST")
          : sourceIntegrationProvider;
  const { order, items } = detail;
  const totalUnits = countTotalOrderUnits(items);
  const groups = buildPickGroups(items);
  const lines = groups.flatMap((group) => group.lines);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [scanNotice, setScanNotice] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const editing = order.status === OrderStatus.PAID && !isMarkingPacked;
  const packed =
    order.status === OrderStatus.PACKED ||
    order.status === OrderStatus.DISPATCHED ||
    order.status === OrderStatus.DELIVERED;
  const required = lines.reduce((sum, line) => sum + line.quantity, 0);
  const verified = packed
    ? required
    : lines.reduce((sum, line) => sum + (picked[line.key] ?? 0), 0);
  const complete = verified === required && required > 0;
  const canMarkPacked =
    complete &&
    !requiresReview(order) &&
    canTransitionOrderStatus(order.status, OrderStatus.PACKED);
  const changeQuantity = (key: string, count: number) => {
    setPicked((prev) => ({ ...prev, [key]: count }));
    setScanNotice(null);
  };
  function scan(code: string) {
    if (!editing || !code) return;
    const matches = lines.filter(
      (line) => line.ean === code || line.sku === code,
    );
    const ambiguous = new Set(matches.map((line) => line.sku)).size > 1;
    const next = matches.find(
      (line) => (picked[line.key] ?? 0) < line.quantity,
    );
    if (!next || ambiguous) {
      playPackingErrorSound(soundEnabled);
      setScanNotice({
        error: true,
        text: tPacking(
          ambiguous
            ? "workspace.ambiguous"
            : matches.length
              ? "workspace.excess"
              : "workspace.unknown",
        ),
      });
      return;
    }
    const count = (picked[next.key] ?? 0) + 1;
    changeQuantity(next.key, count);
    setScanNotice({
      error: false,
      text: `${next.name} · ${count} / ${next.quantity}`,
    });
    playPackingConfirmSound(soundEnabled);
  }
  const signals = extractOrderOperationalSignals(order);
  const deliveryMethod = order.deliveryMethod ?? signals.deliveryMethod;
  const buyerMessage = order.buyerMessage ?? signals.buyerMessage;
  const hasInvoiceRequest =
    order.hasInvoiceRequest ?? signals.hasInvoiceRequest;
  const deliveryCost = signals.deliveryCostAmount;
  const itemSubtotal = items.reduce(
    (total, item) => total + Number(item.unitPriceGross) * item.quantity,
    0,
  );

  return (
    <>
      <Card className="gap-3 py-4 [&_[data-slot=card-header]]:px-4 [&_[data-slot=card-content]]:px-4">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                {order.orderNumber && (
                  <span
                    className="text-2xl font-bold tracking-tight tabular-nums text-primary"
                    translate="no"
                  >
                    #{order.orderNumber}
                  </span>
                )}
                <CardTitle className="text-lg">
                  {order.customerName || order.externalOrderId}
                </CardTitle>
                <StatusBadge
                  label={tOrders(`status.${order.status}`)}
                  tone={mapOrderStatusTone(order.status)}
                />
                {sourceIntegrationProvider || sourceIntegrationName ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {sourceIntegrationProvider ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">
                          {tPacking("workspace.sourceLabel")}:
                        </span>
                        <Badge
                          variant="secondary"
                          className="text-xs font-normal"
                        >
                          {sourceProviderLabel}
                        </Badge>
                      </span>
                    ) : null}
                    {sourceIntegrationName ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">
                          {tPacking("workspace.accountLabel")}:
                        </span>
                        <Badge
                          variant="outline"
                          className="text-xs font-normal"
                        >
                          {sourceIntegrationName}
                        </Badge>
                      </span>
                    ) : null}
                  </span>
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
                {(order.dispatchDeadline || signals.dispatchDeadline) && (
                  <span className="font-semibold text-amber-800 dark:text-amber-200">
                    {tOrders("table.dispatchBy", {
                      timestamp: formatTimestamp(
                        order.dispatchDeadline ??
                          signals.dispatchDeadline ??
                          "",
                        locale,
                      ),
                    })}
                  </span>
                )}
                <CopyableId value={order.externalOrderId} />

                {deliveryMethod ? (
                  <span className="inline-flex items-center gap-1 font-medium text-foreground">
                    <Truck aria-hidden="true" className="size-3.5" />
                    <span>{deliveryMethod}</span>
                  </span>
                ) : null}
                {order.pickupPointId ? (
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground">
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
                onClick={() => {
                  if (typeof window !== "undefined") {
                    window.print();
                  }
                }}
              >
                <Printer aria-hidden="true" className="size-3.5" />
                <span>{tPacking("workspace.printPickingList")}</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
            <div className="min-w-0">
              <span className="text-xs text-muted-foreground">
                {tPacking("workspace.recipient")}
              </span>
              <p className="break-words font-medium">
                {[
                  order.deliveryAddress.name,
                  order.deliveryAddress.company,
                  order.pickupPointId ||
                    [
                      order.deliveryAddress.street,
                      order.deliveryAddress.buildingNumber,
                      order.deliveryAddress.apartmentNumber,
                    ]
                      .filter(Boolean)
                      .join(" "),
                  order.deliveryAddress.postalCode,
                  order.deliveryAddress.city,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {detail.shipment?.trackingNumber && (
              <span className="break-all font-mono tabular-nums">
                {detail.shipment.trackingNumber}
              </span>
            )}
          </div>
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
              <div>
                <p className="text-xs font-semibold">
                  {tOrders("detail.buyerMessageHeading")}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap">{buyerMessage}</p>
              </div>
            </div>
          ) : null}

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">
                {tPacking("workspace.pickHeading")}
              </h2>
              <span
                role="status"
                className="flex items-center gap-1 font-semibold tabular-nums"
              >
                {complete && (
                  <Check
                    className="size-4 text-emerald-600"
                    aria-hidden="true"
                  />
                )}
                {tPacking("workspace.progress", {
                  picked: verified,
                  total: required,
                })}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted print:hidden">
              <div
                className={
                  complete ? "h-full bg-emerald-600" : "h-full bg-primary"
                }
                style={{
                  width: required ? `${(100 * verified) / required}%` : "0%",
                }}
              />
            </div>
            {editing && required > 0 && (
              <form
                className="print:hidden"
                onSubmit={(event) => {
                  event.preventDefault();
                  const field = event.currentTarget.elements.namedItem("scan");
                  if (field instanceof HTMLInputElement) {
                    scan(field.value.trim());
                    field.value = "";
                    field.focus();
                  }
                }}
              >
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <ScanBarcode
                      aria-hidden="true"
                      className="absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      name="scan"
                      className="pl-10"
                      aria-label={tPacking("workspace.scan")}
                      placeholder={tPacking("workspace.scan")}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </div>
                  <Button type="submit" variant="outline">
                    {tPacking("workspace.countOne")}
                  </Button>
                </div>
                {scanNotice && (
                  <p
                    className={
                      scanNotice.error
                        ? "mt-1 text-sm font-medium text-destructive"
                        : "mt-1 text-sm text-emerald-700 dark:text-emerald-300"
                    }
                    role={scanNotice.error ? "alert" : "status"}
                  >
                    {scanNotice.text}
                  </p>
                )}
              </form>
            )}
            {!items.length && <p>{tPacking("workspace.noItems")}</p>}
            <ul className="space-y-2">
              {groups.map(({ item, bundle, lines: groupLines }) => (
                <li
                  key={item.id}
                  className={
                    bundle
                      ? "space-y-2 rounded-lg border bg-muted/20 p-3"
                      : undefined
                  }
                >
                  {bundle && (
                    <>
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">
                          <Layers aria-hidden="true" className="size-4" />
                          {tBundles("badge")}
                        </Badge>
                        <strong>
                          {item.name} × {item.quantity}
                        </strong>
                      </div>
                      <p className="text-sm">
                        {tBundles("packingChecklistHeading")}
                      </p>
                    </>
                  )}
                  {groupLines.map((line) => {
                    const count = packed
                      ? line.quantity
                      : (picked[line.key] ?? 0);
                    const done = count === line.quantity;
                    return (
                      <div
                        key={line.key}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 break-inside-avoid ${done ? "border-emerald-500/40 bg-emerald-500/5" : "bg-card"}`}
                      >
                        <label className="flex min-w-0 flex-1 basis-52 items-center gap-3 has-enabled:cursor-pointer">
                          <Checkbox
                            disabled={!editing}
                            checked={done}
                            indeterminate={!done && count > 0}
                            aria-label={tBundles("pickComponentAria", {
                              quantity: line.quantity,
                              name: line.name,
                            })}
                            onCheckedChange={() =>
                              changeQuantity(line.key, done ? 0 : line.quantity)
                            }
                          />
                          <EntityThumbnail
                            src={line.imageUrl}
                            alt={line.name}
                            size="lg"
                          />
                          <span className="min-w-0 space-y-1">
                            <span className="block break-words font-semibold">
                              {line.name}
                            </span>
                            <span
                              translate="no"
                              className="flex flex-wrap gap-x-3 break-all font-mono text-xs text-muted-foreground"
                            >
                              <span>SKU: {line.sku}</span>
                              {line.ean && <span>EAN: {line.ean}</span>}
                            </span>
                            <span
                              className={
                                line.quantity > 1
                                  ? "inline-block rounded bg-amber-100 px-2 py-0.5 text-sm font-bold text-amber-950"
                                  : "text-xs text-muted-foreground"
                              }
                            >
                              {tPacking("workspace.quantityBadge", {
                                quantity: line.quantity,
                              })}
                            </span>
                          </span>
                        </label>
                        {editing && (
                          <div className="ml-auto flex items-center gap-2 print:hidden">
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              aria-label={tPacking("workspace.minus", {
                                name: line.name,
                              })}
                              disabled={!count}
                              onClick={() =>
                                changeQuantity(line.key, count - 1)
                              }
                            >
                              <Minus aria-hidden="true" />
                            </Button>
                            <span className="min-w-12 text-center font-semibold tabular-nums">
                              {count} / {line.quantity}
                            </span>
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              aria-label={tPacking("workspace.plus", {
                                name: line.name,
                              })}
                              disabled={done}
                              onClick={() =>
                                changeQuantity(line.key, count + 1)
                              }
                            >
                              <Plus aria-hidden="true" />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </li>
              ))}
            </ul>
          </section>

          <details className="text-sm print:hidden">
            <summary className="cursor-pointer font-medium text-muted-foreground">
              {tPacking("workspace.pricing")}
            </summary>
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap justify-between gap-2 py-2 text-xs"
              >
                <span>{item.name}</span>
                <span>
                  {tPacking("workspace.unitPrice", {
                    price: formatMoney(
                      item.unitPriceGross,
                      order.currency,
                      locale,
                    ),
                  })}
                </span>
                <span>
                  {tPacking("workspace.lineTotal", {
                    price: formatMoney(
                      Number(item.unitPriceGross) * item.quantity,
                      order.currency,
                      locale,
                    ),
                  })}
                </span>
              </div>
            ))}
            <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-3">
              <div className="flex flex-wrap justify-between gap-2 sm:block">
                <span className="text-muted-foreground">
                  {tPacking("workspace.productsTotal")}
                </span>
                <p className="font-semibold tabular-nums">
                  {formatMoney(itemSubtotal, order.currency, locale)}
                </p>
              </div>
              <div className="flex flex-wrap justify-between gap-2 sm:block">
                <span className="text-muted-foreground">
                  {tPacking("workspace.shippingCost")}
                </span>
                <p className="font-semibold tabular-nums">
                  {deliveryCost === null
                    ? tPacking("workspace.priceUnavailable")
                    : formatMoney(
                        deliveryCost,
                        signals.deliveryCostCurrency ?? order.currency,
                        locale,
                      )}
                </p>
              </div>
              <div className="flex flex-wrap justify-between gap-2 border-t pt-2 sm:block sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                <span className="text-muted-foreground">
                  {tPacking("workspace.orderTotal")}
                </span>
                <p className="font-semibold tabular-nums">
                  {formatMoney(order.totalGross, order.currency, locale)}
                </p>
              </div>
            </div>
          </details>

          {markPackedError ? <ProblemAlert error={markPackedError} /> : null}

          {order.status === OrderStatus.PAID ? (
            !renderDispatch && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  {tPacking("workspace.markPackedHint")}
                </p>
                <Button
                  type="button"
                  disabled={!canMarkPacked || isMarkingPacked}
                  onClick={onMarkAsPacked}
                >
                  {isMarkingPacked
                    ? tPacking("workspace.markingPacked")
                    : tPacking("workspace.markPackedButton")}
                </Button>
              </div>
            )
          ) : order.status === OrderStatus.PACKED ? (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {tPacking("workspace.alreadyPackedHint")}
            </p>
          ) : packed ? (
            <p className="text-xs text-muted-foreground">
              {tPacking("workspace.alreadyDispatchedHint")}
            </p>
          ) : null}
        </CardContent>
      </Card>
      {renderDispatch?.(canMarkPacked)}
    </>
  );
}
