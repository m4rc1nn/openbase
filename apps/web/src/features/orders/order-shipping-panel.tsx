"use client";

import Link from "next/link";
import {
  OrderStatus,
  type Address,
  type OrderShipmentSummary,
  type OrderSummary,
} from "@openbase/contracts";
import {
  Download,
  ExternalLink,
  FileText,
  MapPin,
  Package,
  PackageCheck,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getShipmentLabelUrl } from "@/lib/api/shipments";

function formatAddressLines(
  address: Address,
  formatPhone: (phone: string) => string,
  formatNip: (nip: string) => string,
): readonly string[] {
  const streetLine = address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
  return [
    address.name,
    ...(address.company ? [address.company] : []),
    streetLine,
    `${address.postalCode} ${address.city}, ${address.countryCode}`,
    ...(address.phoneNumber ? [formatPhone(address.phoneNumber)] : []),
    ...(address.nip ? [formatNip(address.nip)] : []),
  ];
}

export interface OrderShippingPanelProps {
  readonly order: OrderSummary;
  readonly shipment: OrderShipmentSummary | null;
}

export function OrderShippingPanel({
  order,
  shipment,
}: OrderShippingPanelProps) {
  const tOrders = useTranslations("orders");
  const isPackable =
    order.status === OrderStatus.PAID || order.status === OrderStatus.PACKED;

  const deliveryLines = formatAddressLines(
    order.deliveryAddress,
    (phone) => tOrders("detail.phoneLine", { phone }),
    (nip) => tOrders("detail.nipLine", { nip }),
  );
  const invoiceLines = order.invoiceAddress
    ? formatAddressLines(
        order.invoiceAddress,
        (phone) => tOrders("detail.phoneLine", { phone }),
        (nip) => tOrders("detail.nipLine", { nip }),
      )
    : null;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <User aria-hidden="true" className="size-4 text-muted-foreground" />
            <span>{tOrders("detail.customerHeading")}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="space-y-0.5">
            <div className="font-medium text-foreground">
              {order.customerName}
            </div>
            <div className="text-xs text-muted-foreground">
              {order.customerEmail}
            </div>
            {order.customerPhone ? (
              <div className="text-xs text-muted-foreground">
                {order.customerPhone}
              </div>
            ) : null}
          </div>

          <div className="space-y-1 border-t pt-3">
            <div className="text-xs font-medium text-muted-foreground">
              {tOrders("detail.deliveryAddressLabel")}
            </div>
            <address className="text-xs not-italic text-foreground">
              {deliveryLines.map((line, index) => (
                <div key={`${index}-${line}`}>{line}</div>
              ))}
            </address>
            {order.pickupPointId ? (
              <p className="flex items-center gap-1.5 pt-1 font-mono text-xs text-foreground">
                <MapPin
                  aria-hidden="true"
                  className="size-3.5 text-muted-foreground"
                />
                <span translate="no">
                  {tOrders("detail.pickupPoint", { id: order.pickupPointId })}
                </span>
              </p>
            ) : null}
          </div>

          {invoiceLines ? (
            <div className="space-y-1 border-t pt-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <FileText aria-hidden="true" className="size-3.5" />
                <span>{tOrders("detail.invoiceHeading")}</span>
              </div>
              <address className="text-xs not-italic text-foreground">
                {invoiceLines.map((line, index) => (
                  <div key={`${index}-${line}`}>{line}</div>
                ))}
              </address>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Package
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <span>{tOrders("detail.shipmentHeading")}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {shipment ? (
            <>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {shipment.carrier}
                  </span>
                  <StatusBadge
                    label={
                      isKnownShipmentStatus(shipment.status)
                        ? tOrders(`detail.shipmentStatus.${shipment.status}`)
                        : shipment.status
                    }
                    tone={mapShipmentStatusTone(shipment.status)}
                  />
                </div>
                <p
                  translate="no"
                  className="font-mono text-xs text-muted-foreground"
                >
                  {tOrders("detail.trackingLabel", {
                    trackingNumber: shipment.trackingNumber,
                  })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                {shipment.hasLabel ? (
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
                      {shipment.labelFormat ? ` (${shipment.labelFormat})` : ""}
                    </span>
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {tOrders("detail.labelNotAvailable")}
                  </span>
                )}
                {shipment.trackingUrl ? (
                  <a
                    href={shipment.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    <span>{tOrders("detail.trackAction")}</span>
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {tOrders("detail.noShipmentYet")}
              </p>
              {isPackable ? (
                <Link
                  href={`/packing?orderId=${encodeURIComponent(order.id)}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <PackageCheck aria-hidden="true" className="size-3.5" />
                  <span>{tOrders("table.goToPacking")}</span>
                </Link>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
