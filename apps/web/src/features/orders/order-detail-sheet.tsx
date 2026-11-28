"use client";

import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type Address,
  type OrderSummary,
} from "@openbase/contracts";
import {
  AlertCircle,
  ArrowRight,
  Download,
  ExternalLink,
  MapPin,
  Package,
  RefreshCw,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapPaymentStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { useOrderDetailQuery } from "./use-orders-queries";

export interface OrderDetailSheetProps {
  readonly orderId: string | null;
  readonly onClose: () => void;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderDetailSheet({
  orderId,
  onClose,
  onRequestStatusTransition,
}: OrderDetailSheetProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data, error, isPending, refetch } = useOrderDetailQuery(orderId);

  const order = data?.order;
  const allowedNext = order ? ORDER_STATUS_TRANSITIONS[order.status] : [];

  const formatAddressLines = (address: Address): readonly string[] => {
    const streetLine = address.apartmentNumber
      ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
      : `${address.street} ${address.buildingNumber}`;
    return [
      address.name,
      ...(address.company ? [address.company] : []),
      streetLine,
      `${address.postalCode} ${address.city}, ${address.countryCode}`,
      ...(address.phoneNumber
        ? [tOrders("detail.phoneLine", { phone: address.phoneNumber })]
        : []),
      ...(address.nip ? [tOrders("detail.nipLine", { nip: address.nip })] : []),
    ];
  };

  return (
    <Sheet
      open={Boolean(orderId)}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle translate="no" className="font-mono text-base">
            {order ? order.externalOrderId : tOrders("detail.fallbackTitle")}
          </SheetTitle>
          <SheetDescription>
            {order
              ? tOrders("detail.createdSubtitle", {
                  timestamp: formatTimestamp(
                    order.externalCreatedAt ?? order.createdAt,
                    locale,
                  ),
                })
              : tOrders("detail.fallbackDescription")}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 p-6">
          {isPending ? (
            <div aria-busy="true" className="space-y-4">
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-32 w-full rounded-lg" />
              <Skeleton className="h-40 w-full rounded-lg" />
            </div>
          ) : error ? (
            <div
              role="alert"
              className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
            >
              <div className="flex items-start gap-2 text-destructive">
                <AlertCircle
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <div className="space-y-1">
                  <p className="font-medium">
                    {isApiProblemError(error) && error.status === 404
                      ? tOrders("detail.notFoundTitle")
                      : isApiProblemError(error)
                        ? error.title
                        : tOrders("detail.loadErrorTitle")}
                  </p>
                  <p className="text-xs">
                    {isApiProblemError(error)
                      ? (error.detail ?? error.message)
                      : error.message}
                  </p>
                  {isApiProblemError(error) && error.correlationId ? (
                    <p className="font-mono text-xs opacity-80">
                      {tCommon("correlationId", { id: error.correlationId })}
                    </p>
                  ) : null}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void refetch();
                }}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>{tCommon("retry")}</span>
              </Button>
            </div>
          ) : data && order ? (
            <>
              <section
                aria-label={tOrders("detail.statusSectionLabel")}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      label={tOrders(`status.${order.status}`)}
                      tone={mapOrderStatusTone(order.status)}
                    />
                    <StatusBadge
                      label={tOrders("detail.paymentBadge", {
                        status: tOrders(`paymentStatus.${order.paymentStatus}`),
                      })}
                      tone={mapPaymentStatusTone(order.paymentStatus)}
                    />
                  </div>
                  <span className="text-base font-semibold tabular-nums">
                    {formatMoney(order.totalGross, order.currency, locale)}
                  </span>
                </div>

                {allowedNext.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {allowedNext.map((nextStatus) => {
                      const isDestructive =
                        nextStatus === OrderStatus.CANCELLED ||
                        nextStatus === OrderStatus.RETURNED;
                      return (
                        <Button
                          key={nextStatus}
                          type="button"
                          size="sm"
                          variant={isDestructive ? "destructive" : "outline"}
                          onClick={() =>
                            onRequestStatusTransition(order, nextStatus)
                          }
                        >
                          {tOrders("table.markStatus", {
                            status: tOrders(`status.${nextStatus}`),
                          })}
                        </Button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {tOrders("detail.terminalNotice")}
                  </p>
                )}
              </section>

              <Separator />

              {data.shipment ? (
                <>
                  <section
                    aria-labelledby="detail-shipment-heading"
                    className="space-y-2"
                  >
                    <h2
                      id="detail-shipment-heading"
                      className="flex items-center gap-2 text-sm font-semibold text-foreground"
                    >
                      <Package aria-hidden="true" className="size-4" />
                      <span>{tOrders("detail.shipmentHeading")}</span>
                    </h2>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">
                            {data.shipment.carrier}
                          </span>
                          <StatusBadge
                            label={
                              isKnownShipmentStatus(data.shipment.status)
                                ? tOrders(
                                    `detail.shipmentStatus.${data.shipment.status}`,
                                  )
                                : data.shipment.status
                            }
                            tone={mapShipmentStatusTone(data.shipment.status)}
                          />
                        </div>
                        <p
                          translate="no"
                          className="font-mono text-xs text-muted-foreground"
                        >
                          {tOrders("detail.trackingLabel", {
                            trackingNumber: data.shipment.trackingNumber,
                          })}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {data.shipment.trackingUrl ? (
                          <a
                            href={data.shipment.trackingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={buttonVariants({
                              variant: "outline",
                              size: "sm",
                            })}
                          >
                            <span>{tOrders("detail.trackAction")}</span>
                            <ExternalLink
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          </a>
                        ) : null}
                        {data.shipment.hasLabel ? (
                          <a
                            href={getShipmentLabelUrl(order.id)}
                            download
                            className={buttonVariants({
                              variant: "default",
                              size: "sm",
                            })}
                          >
                            <Download aria-hidden="true" className="size-3.5" />
                            <span>
                              {tOrders("detail.downloadLabel")}
                              {data.shipment.labelFormat
                                ? ` (${data.shipment.labelFormat})`
                                : ""}
                            </span>
                          </a>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {tOrders("detail.labelNotAvailable")}
                          </span>
                        )}
                      </div>
                    </div>
                  </section>
                  <Separator />
                </>
              ) : null}

              <section
                aria-labelledby="detail-customer-heading"
                className="grid gap-4 sm:grid-cols-2"
              >
                <div className="space-y-1.5">
                  <h2
                    id="detail-customer-heading"
                    className="text-sm font-semibold text-foreground"
                  >
                    {tOrders("detail.customerHeading")}
                  </h2>
                  <p className="text-sm font-medium text-foreground">
                    {order.customerName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {order.customerEmail}
                  </p>
                  {order.customerPhone ? (
                    <p className="text-xs text-muted-foreground">
                      {order.customerPhone}
                    </p>
                  ) : null}
                  <address className="pt-1 text-xs not-italic text-muted-foreground">
                    {formatAddressLines(order.deliveryAddress).map(
                      (line, index) => (
                        <div key={`${index}-${line}`}>{line}</div>
                      ),
                    )}
                  </address>
                  {order.pickupPointId ? (
                    <p className="flex items-center gap-1 pt-1 font-mono text-xs text-foreground">
                      <MapPin aria-hidden="true" className="size-3.5" />
                      <span>
                        {tOrders("detail.pickupPoint", {
                          id: order.pickupPointId,
                        })}
                      </span>
                    </p>
                  ) : null}
                </div>

                {order.invoiceAddress ? (
                  <div className="space-y-1.5">
                    <h2 className="text-sm font-semibold text-foreground">
                      {tOrders("detail.invoiceHeading")}
                    </h2>
                    <address className="text-xs not-italic text-muted-foreground">
                      {formatAddressLines(order.invoiceAddress).map(
                        (line, index) => (
                          <div key={`${index}-${line}`}>{line}</div>
                        ),
                      )}
                    </address>
                  </div>
                ) : null}
              </section>

              <Separator />

              <section
                aria-labelledby="detail-items-heading"
                className="space-y-2"
              >
                <h2
                  id="detail-items-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  {tOrders("detail.lineItemsHeading", {
                    count: data.items.length,
                  })}
                </h2>
                {data.items.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {tOrders("detail.noLineItems")}
                  </p>
                ) : (
                  <div className="rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">
                            {tOrders("detail.itemColumn")}
                          </TableHead>
                          <TableHead scope="col">
                            {tOrders("detail.skuColumn")}
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            {tOrders("detail.qtyColumn")}
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            {tOrders("detail.unitGrossColumn")}
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            {tOrders("detail.vatColumn")}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.items.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="max-w-48">
                              <div className="truncate font-medium">
                                {item.name}
                              </div>
                              {item.ean ? (
                                <div
                                  translate="no"
                                  className="font-mono text-xs text-muted-foreground"
                                >
                                  {tOrders("detail.eanLine", { ean: item.ean })}
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell
                              translate="no"
                              className="font-mono text-xs"
                            >
                              {item.sku}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {item.quantity}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatMoney(
                                item.unitPriceGross,
                                order.currency,
                                locale,
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {item.vatRate}%
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </section>

              <Separator />

              <section
                aria-labelledby="detail-history-heading"
                className="space-y-3"
              >
                <h2
                  id="detail-history-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  {tOrders("detail.historyHeading", {
                    count: data.statusHistory.length,
                  })}
                </h2>
                {data.statusHistory.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {tOrders("detail.noHistory")}
                  </p>
                ) : (
                  <ol className="space-y-3 border-l border-border pl-4">
                    {data.statusHistory.map((entry) => (
                      <li key={entry.id} className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            label={tOrders(`status.${entry.previousStatus}`)}
                            tone={mapOrderStatusTone(entry.previousStatus)}
                            showDot={false}
                          />
                          <ArrowRight
                            aria-hidden="true"
                            className="size-3 text-muted-foreground"
                          />
                          <StatusBadge
                            label={tOrders(`status.${entry.newStatus}`)}
                            tone={mapOrderStatusTone(entry.newStatus)}
                            showDot={false}
                          />
                          <span className="ml-auto text-muted-foreground tabular-nums">
                            {formatTimestamp(entry.createdAt, locale)}
                          </span>
                        </div>
                        <p className="text-muted-foreground">
                          {tOrders("detail.actorLine", {
                            actorType: entry.actorType,
                            actorId: entry.actorId,
                          })}
                        </p>
                        {entry.reason ? (
                          <p className="text-foreground">
                            {tOrders("detail.reasonLine", {
                              reason: entry.reason,
                            })}
                          </p>
                        ) : null}
                        {entry.correlationId ? (
                          <p className="font-mono text-muted-foreground">
                            {tOrders("detail.correlationLine", {
                              correlationId: entry.correlationId,
                            })}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
