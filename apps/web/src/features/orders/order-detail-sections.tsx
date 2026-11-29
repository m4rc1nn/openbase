"use client";

import Link from "next/link";
import type {
  Address,
  OrderLineItemResponse,
  OrderShipmentSummary,
  OrderStatusHistoryEntry,
  OrderSummary,
} from "@openbase/contracts";
import {
  ArrowRight,
  Download,
  ExternalLink,
  MapPin,
  Package,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapOrderStatusTone,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { formatMoney, formatTimestamp } from "@/lib/formatters";

/**
 * Renders the shipment summary, tracking link, and label download action for an order.
 */
export function OrderShipmentSection({
  orderId,
  shipment,
}: {
  readonly orderId: string;
  readonly shipment: OrderShipmentSummary;
}) {
  const tOrders = useTranslations("orders");

  return (
    <section aria-labelledby="detail-shipment-heading" className="space-y-2">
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
            <span className="font-medium">{shipment.carrier}</span>
            <StatusBadge
              label={
                isKnownShipmentStatus(shipment.status)
                  ? tOrders(`detail.shipmentStatus.${shipment.status}`)
                  : shipment.status
              }
              tone={mapShipmentStatusTone(shipment.status)}
            />
          </div>
          <p translate="no" className="font-mono text-xs text-muted-foreground">
            {tOrders("detail.trackingLabel", {
              trackingNumber: shipment.trackingNumber,
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {shipment.trackingUrl ? (
            <a
              href={shipment.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <span>{tOrders("detail.trackAction")}</span>
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          ) : null}
          {shipment.hasLabel ? (
            <a
              href={getShipmentLabelUrl(orderId)}
              download
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              <Download aria-hidden="true" className="size-3.5" />
              <span>
                {tOrders("detail.downloadLabel")}
                {shipment.labelFormat ? ` (${shipment.labelFormat})` : ""}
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
  );
}

/**
 * Renders customer contact details, delivery address, pickup point, and optional invoice address.
 */
export function OrderAddressesSection({
  order,
}: {
  readonly order: OrderSummary;
}) {
  const tOrders = useTranslations("orders");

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
        <p className="text-xs text-muted-foreground">{order.customerEmail}</p>
        {order.customerPhone ? (
          <p className="text-xs text-muted-foreground">{order.customerPhone}</p>
        ) : null}
        <address className="pt-1 text-xs not-italic text-muted-foreground">
          {formatAddressLines(order.deliveryAddress).map((line, index) => (
            <div key={`${index}-${line}`}>{line}</div>
          ))}
        </address>
        {order.pickupPointId ? (
          <p className="flex items-center gap-1 pt-1 font-mono text-xs text-foreground">
            <MapPin aria-hidden="true" className="size-3.5" />
            <span translate="no">
              {tOrders("detail.pickupPoint", { id: order.pickupPointId })}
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
            {formatAddressLines(order.invoiceAddress).map((line, index) => (
              <div key={`${index}-${line}`}>{line}</div>
            ))}
          </address>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Renders the order's line-item table with SKU, EAN, quantities, and gross prices.
 */
export function OrderLineItemsSection({
  currency,
  items,
}: {
  readonly currency: string;
  readonly items: readonly OrderLineItemResponse[];
}) {
  const tOrders = useTranslations("orders");
  const locale = useLocale();

  return (
    <section aria-labelledby="detail-items-heading" className="space-y-2">
      <h2
        id="detail-items-heading"
        className="text-sm font-semibold text-foreground"
      >
        {tOrders("detail.lineItemsHeading", { count: items.length })}
      </h2>
      {items.length === 0 ? (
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
                <TableHead scope="col">{tOrders("detail.skuColumn")}</TableHead>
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
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="max-w-56">
                    <div className="flex items-center gap-2.5">
                      <EntityThumbnail
                        src={item.imageUrl}
                        alt={item.name}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{item.name}</div>
                        {item.ean ? (
                          <div
                            translate="no"
                            className="font-mono text-xs text-muted-foreground"
                          >
                            {tOrders("detail.eanLine", { ean: item.ean })}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell translate="no" className="font-mono text-xs">
                    {item.sku ? (
                      <Link
                        href={`/products?search=${encodeURIComponent(item.sku)}`}
                        className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {item.sku}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {item.quantity}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(item.unitPriceGross, currency, locale)}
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
  );
}

/**
 * Renders the chronological order status audit timeline.
 */
export function OrderStatusHistorySection({
  statusHistory,
}: {
  readonly statusHistory: readonly OrderStatusHistoryEntry[];
}) {
  const tOrders = useTranslations("orders");
  const locale = useLocale();

  return (
    <section aria-labelledby="detail-history-heading" className="space-y-3">
      <h2
        id="detail-history-heading"
        className="text-sm font-semibold text-foreground"
      >
        {tOrders("detail.historyHeading", { count: statusHistory.length })}
      </h2>
      {statusHistory.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {tOrders("detail.noHistory")}
        </p>
      ) : (
        <ol className="space-y-3 border-l border-border pl-4">
          {statusHistory.map((entry) => (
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
              {entry.reason ? (
                <p className="text-foreground">
                  {tOrders("detail.reasonLine", { reason: entry.reason })}
                </p>
              ) : null}
              <details className="text-muted-foreground">
                <summary className="cursor-pointer text-[11px]">
                  {entry.actorType}
                </summary>
                <div className="mt-1 space-y-0.5 pl-2">
                  <p>
                    {tOrders("detail.actorLine", {
                      actorType: entry.actorType,
                      actorId: entry.actorId,
                    })}
                  </p>
                  {entry.correlationId ? (
                    <p className="font-mono">
                      {tOrders("detail.correlationLine", {
                        correlationId: entry.correlationId,
                      })}
                    </p>
                  ) : null}
                </div>
              </details>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
